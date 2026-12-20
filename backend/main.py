"""Study desk API: questions, curriculum training, progress, and term papers."""

from __future__ import annotations

import hashlib
import hmac
import json
import re
import secrets
import urllib.error
import urllib.request
from pathlib import Path
from uuid import uuid4

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, PlainTextResponse
from fastapi.staticfiles import StaticFiles
from pypdf import PdfReader

import chat
import curriculum
import db
import grok
import indexer

ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / "frontend" / "dist"
INDEX = indexer.PassageIndex()
PAPERS: dict[tuple[int, int], list[dict]] = {}
COVERAGE: list[dict] | None = None

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.on_event("startup")
def startup() -> None:
    db.init_db()
    with db.connect() as conn:
        count = conn.execute("SELECT COUNT(*) AS n FROM chunks").fetchone()["n"]
        if count == 0:
            indexer.train_library(conn, [db.UPLOADS, db.MATERIAL])
        INDEX.load(conn)
        chat.bind_index(INDEX)


def reload_index() -> None:
    global COVERAGE
    COVERAGE = None
    with db.connect() as conn:
        INDEX.load(conn)


def session_token(request: Request) -> str | None:
    header = request.headers.get("authorization", "")
    if header.lower().startswith("bearer "):
        token = header[7:].strip()
        return token or None
    return None


def require_person(request: Request, conn, role: str | None = None) -> dict:
    token = session_token(request)
    if not token:
        raise HTTPException(401, "Sign in to continue.")
    found = db.person_for_token(conn, token)
    if not found or not found.get("active", 1):
        raise HTTPException(401, "Sign in again.")
    if role and found["role"] != role:
        raise HTTPException(403, "This view is for a different role.")
    return db.public_person(found)


def require_staff(request: Request, conn) -> dict:
    found = require_person(request, conn)
    if found["role"] not in {"teacher", "admin"}:
        raise HTTPException(403, "This view is for a different role.")
    return found


def _query_id(request: Request, name: str) -> str:
    return str(request.query_params.get(name) or "").strip()


def person_in_role(conn, person_id: str, role: str) -> dict:
    row = conn.execute("SELECT * FROM people WHERE id = ?", (person_id,)).fetchone()
    if not row or row["role"] != role:
        label = "student" if role == "student" else "parent"
        raise HTTPException(404, f"That {label} is not on this desk.")
    return db.public_person(dict(row))


def desk_student(request: Request, conn) -> dict:
    actor = require_person(request, conn)
    if actor["role"] == "student":
        return actor
    if actor["role"] not in {"teacher", "admin"}:
        raise HTTPException(403, "This view is for a different role.")
    student_id = _query_id(request, "student_id")
    if not student_id:
        raise HTTPException(400, "Choose a student.")
    return person_in_role(conn, student_id, "student")


@app.get("/api/health")
def health():
    with db.connect() as conn:
        documents = conn.execute("SELECT COUNT(*) AS n FROM documents").fetchone()["n"]
        chunks = conn.execute("SELECT COUNT(*) AS n FROM chunks").fetchone()["n"]
    return {"ok": True, "database": "Whatsapp Tutor", "documents": documents, "passages": chunks}


@app.get("/api/whatsapp")
def whatsapp_verify(request: Request):
    params = request.query_params
    with db.connect() as conn:
        expected = db.setting(conn, "whatsapp_verify_token")
    mode = params.get("hub.mode")
    token = params.get("hub.verify_token")
    if mode == "subscribe" and expected and token == expected:
        return PlainTextResponse(params.get("hub.challenge", ""))
    raise HTTPException(403, "Verification failed.")


@app.post("/api/whatsapp")
async def whatsapp_inbound(request: Request):
    raw = await request.body()
    with db.connect() as conn:
        secret = db.setting(conn, "whatsapp_app_secret")
        if secret and not _whatsapp_signature(secret, raw, request.headers.get("x-hub-signature-256", "")):
            raise HTTPException(403, "The signature was not valid.")
        try:
            payload = json.loads(raw.decode() or "{}")
        except json.JSONDecodeError:
            return {"ok": True}
        for item in _whatsapp_incoming(payload):
            if item["text"] is None:
                if not chat.remember(conn, item["id"]):
                    continue
                conn.commit()
                _send_whatsapp(
                    conn,
                    item["phone"],
                    "Send the question as a text message. A photo or PDF can be attached on the desk.",
                )
                continue
            replies = chat.accept_whatsapp(conn, item["phone"], item["text"], item["id"])
            conn.commit()
            for reply in replies:
                _send_whatsapp(conn, item["phone"], reply)
    return {"ok": True}


@app.get("/api/chat")
def chat_thread(request: Request):
    before = _optional_int(request.query_params.get("before"))
    chat_id = _optional_int(request.query_params.get("chat_id"))
    with db.connect() as conn:
        student = desk_student(request, conn)
        return chat.bundle(conn, student, chat_id=chat_id, before=before)


@app.delete("/api/chats/{chat_id}")
def chat_remove(chat_id: int, request: Request):
    with db.connect() as conn:
        student = desk_student(request, conn)
        if not chat.delete_chat(conn, student["id"], chat_id):
            raise HTTPException(404, "That chat is not on this desk.")
        conn.commit()
        return chat.bundle(conn, student)


@app.post("/api/chats")
def chat_create(request: Request):
    with db.connect() as conn:
        student = desk_student(request, conn)
        chat_id = chat.open_chat(conn, student["id"], None, create=True)
        conn.commit()
        return chat.bundle(conn, student, chat_id=chat_id)


@app.post("/api/chat")
async def chat_send(request: Request):
    incoming = await _read_chat(request)
    text = incoming["text"]
    data = incoming["data"]
    mime = incoming["mime"]
    kind = incoming["kind"]
    purpose = incoming["purpose"]
    requested = incoming["chat_id"]
    filename = incoming["filename"]
    if len(text) > 2000:
        raise HTTPException(400, "That message is too long.")
    if purpose == "mark" and kind != "image":
        raise HTTPException(400, "Paste a photo of the working.")
    if not text and not data:
        raise HTTPException(400, "Write a message, or attach a photo, a document, or a voice note.")
    with db.connect() as conn:
        student = desk_student(request, conn)
        seed = text or filename or "Question"
        chosen = chat.open_chat(conn, student["id"], requested, seed=seed, create=requested is None)
        if purpose == "mark":
            chat.mark_working(conn, student, text, data, mime, chat_id=chosen)
        elif kind == "image":
            seen = grok.read_image(conn, data, mime)
            question = f"{text}\n{seen}".strip() if text and seen else (seen or text)
            if not question:
                question = "Answer the mathematics question in the picture."
            shown = seen or text or "Pasted image"
            chat.turn(
                conn,
                student,
                question,
                "desk",
                display=f"Photo:\n{shown}",
                image=data,
                mime=mime,
                chat_id=chosen,
            )
        elif kind == "document":
            extracted = _pdf_text(data)
            question = f"{text}\n{extracted}".strip() if text and extracted else (extracted or text)
            if not question:
                raise HTTPException(400, "That document had no readable question. Type the question as well.")
            shown = extracted or text or filename or "Document"
            chat.turn(
                conn,
                student,
                question[:2000],
                "desk",
                display=f"Document · {filename or 'PDF'}:\n{shown[:1800]}",
                chat_id=chosen,
            )
        elif kind == "audio":
            spoken = text or grok.read_audio(conn, data, mime)
            if not spoken:
                raise HTTPException(400, "The voice note could not be read. Type the question, or try again.")
            chat.turn(
                conn,
                student,
                spoken[:2000],
                "desk",
                display=f"Voice note:\n{spoken[:1800]}",
                chat_id=chosen,
            )
        else:
            chat.turn(conn, student, text, "desk", chat_id=chosen)
        conn.commit()
        return chat.bundle(conn, student, chat_id=chosen)


@app.post("/api/chat/focus")
async def chat_focus(request: Request):
    body = await request.json()
    concept = str(body.get("concept") or "").strip()
    with db.connect() as conn:
        student = desk_student(request, conn)
        focus = chat.set_focus(conn, student, concept)
        if concept and not focus:
            raise HTTPException(404, "That topic is not in this grade.")
        conn.commit()
    return {"focus": focus}


@app.post("/api/chat/drill")
async def chat_drill(request: Request):
    body = {}
    if "application/json" in request.headers.get("content-type", ""):
        body = await request.json()
    requested = _optional_int(body.get("chat_id") if isinstance(body, dict) else None)
    with db.connect() as conn:
        student = desk_student(request, conn)
        chosen = chat.open_chat(
            conn,
            student["id"],
            requested,
            seed="Three quick questions",
            create=requested is None,
        )
        chat.begin_drill(conn, student, chat_id=chosen)
        conn.commit()
        return chat.bundle(conn, student, chat_id=chosen)


@app.get("/api/admin/whatsapp")
def whatsapp_settings(request: Request):
    with db.connect() as conn:
        require_person(request, conn, "admin")
        return _whatsapp_public(conn)


@app.put("/api/admin/whatsapp")
async def save_whatsapp_settings(request: Request):
    body = await request.json()
    phone_id = re.sub(r"\D", "", str(body.get("phone_number_id") or ""))
    verify = str(body.get("verify_token") or "").strip()
    token = str(body.get("token") or "").strip()
    secret = str(body.get("app_secret") or "").strip()
    if phone_id and not re.fullmatch(r"\d{6,22}", phone_id):
        raise HTTPException(400, "The phone number ID is the number from the WhatsApp business account.")
    if verify and len(verify) < 8:
        raise HTTPException(400, "Use a verify token of at least 8 characters.")
    with db.connect() as conn:
        require_person(request, conn, "admin")
        db.save_setting(conn, "whatsapp_phone_id", phone_id)
        if verify:
            db.save_setting(conn, "whatsapp_verify_token", verify)
        if token:
            db.save_setting(conn, "whatsapp_token", token)
        if secret:
            db.save_setting(conn, "whatsapp_app_secret", secret)
        conn.commit()
        return _whatsapp_public(conn)


@app.get("/api/admin/grok")
def grok_settings(request: Request):
    with db.connect() as conn:
        require_person(request, conn, "admin")
        return {
            "key_set": bool(db.setting(conn, "grok_api_key")),
            "gemini_key_set": bool(db.setting(conn, "gemini_api_key")),
            "provider": "gemini" if db.setting(conn, "gemini_api_key") else "grok",
        }


@app.put("/api/admin/grok")
async def save_grok_settings(request: Request):
    body = await request.json()
    key = str(body.get("api_key") or "").strip()
    gemini = str(body.get("gemini_api_key") or "").strip()
    if key and len(key) < 12:
        raise HTTPException(400, "Paste the full Grok API key.")
    if gemini and len(gemini) < 12:
        raise HTTPException(400, "Paste the full Gemini API key.")
    with db.connect() as conn:
        require_person(request, conn, "admin")
        if key:
            db.save_setting(conn, "grok_api_key", key)
        if gemini:
            db.save_setting(conn, "gemini_api_key", gemini)
        conn.commit()
        return {
            "key_set": bool(db.setting(conn, "grok_api_key")),
            "gemini_key_set": bool(db.setting(conn, "gemini_api_key")),
            "provider": "gemini" if db.setting(conn, "gemini_api_key") else "grok",
        }


@app.post("/api/session")
async def sign_in(request: Request):
    body = await request.json()
    username = str(body.get("username") or "")
    password = str(body.get("password") or "")
    with db.connect() as conn:
        status, found = db.authenticate(conn, username, password)
        if status == "inactive":
            raise HTTPException(403, "This account is not active. Ask an administrator.")
        if status != "ok" or not found:
            raise HTTPException(401, "The username or password is not correct.")
        token = db.open_session(conn, found["id"])
        conn.commit()
        person = db.public_person(found)
        if person["role"] == "parent":
            person["children"] = db.children_of(conn, person["id"])
    return {"token": token, "person": person}


@app.delete("/api/session")
def sign_out(request: Request):
    token = session_token(request)
    if token:
        with db.connect() as conn:
            db.close_session(conn, token)
            conn.commit()
    return {"ok": True}


@app.get("/api/admin/users")
def admin_users(request: Request):
    with db.connect() as conn:
        require_person(request, conn, "admin")
        return {"users": db.list_users(conn)}


@app.post("/api/admin/users")
async def admin_create_user(request: Request):
    body = await request.json()
    name, username, password, role, grade, parent_id = _user_fields(body, creating=True)
    phone = _optional_phone(body.get("phone")) if role == "student" else None
    with db.connect() as conn:
        require_person(request, conn, "admin")
        try:
            created = db.create_user(
                conn,
                name=name,
                username=username,
                password=password,
                role=role,
                grade=grade,
                parent_id=parent_id,
                phone=phone,
            )
        except ValueError as error:
            raise HTTPException(400, str(error)) from error
        conn.commit()
        users = db.list_users(conn)
        made = next(user for user in users if user["id"] == created["id"])
    return made


@app.patch("/api/admin/users/{user_id}")
async def admin_update_user(user_id: str, request: Request):
    body = await request.json()
    name = _clean_name(body.get("name")) if "name" in body else None
    password = str(body.get("password") or "").strip() or None
    if password is not None and len(password) < 6:
        raise HTTPException(400, "Use a password of at least 6 characters.")
    grade = body.get("grade")
    if grade is not None and grade != "":
        try:
            grade = int(grade)
        except (TypeError, ValueError):
            raise HTTPException(400, "Choose grade 7, 8, or 9.")
        if grade not in (7, 8, 9):
            raise HTTPException(400, "Choose grade 7, 8, or 9.")
    else:
        grade = None
    active = body.get("active")
    if active is not None:
        active = 1 if active else 0
    parent_id = str(body.get("parent_id") or "").strip() or None
    set_phone = "phone" in body
    phone = _optional_phone(body.get("phone")) if set_phone else None
    with db.connect() as conn:
        admin = require_person(request, conn, "admin")
        try:
            updated = db.update_user(
                conn,
                user_id,
                actor_id=admin["id"],
                name=name,
                grade=grade,
                parent_id=parent_id,
                clear_parent=bool(body.get("clear_parent")),
                active=active,
                password=password,
                phone=phone,
                set_phone=set_phone,
            )
        except ValueError as error:
            raise HTTPException(400, str(error)) from error
        conn.commit()
    return updated


def _optional_phone(value) -> str | None:
    raw = str(value or "").strip()
    if not raw:
        return None
    try:
        return db.normalise_phone(raw)
    except ValueError as error:
        raise HTTPException(400, str(error)) from error


def _whatsapp_public(conn) -> dict:
    verify = db.setting(conn, "whatsapp_verify_token")
    if not verify:
        verify = secrets.token_urlsafe(18)
        db.save_setting(conn, "whatsapp_verify_token", verify)
        conn.commit()
    return {
        "phone_number_id": db.setting(conn, "whatsapp_phone_id"),
        "verify_token": verify,
        "token_set": bool(db.setting(conn, "whatsapp_token")),
        "secret_set": bool(db.setting(conn, "whatsapp_app_secret")),
        "webhook_path": "/api/whatsapp",
    }


def _whatsapp_signature(secret: str, raw: bytes, header: str) -> bool:
    if not header.startswith("sha256="):
        return False
    digest = hmac.new(secret.encode(), raw, hashlib.sha256).hexdigest()
    return hmac.compare_digest(digest, header[7:])


def _whatsapp_incoming(payload: dict) -> list[dict]:
    found = []
    for entry in payload.get("entry") or []:
        for change in entry.get("changes") or []:
            value = change.get("value") or {}
            for message in value.get("messages") or []:
                try:
                    phone = db.normalise_phone(str(message.get("from") or ""))
                except ValueError:
                    continue
                kind = message.get("type")
                text = None
                if kind == "text":
                    text = str((message.get("text") or {}).get("body") or "").strip()
                    if not text:
                        continue
                elif kind not in {"image", "document", "audio", "video", "sticker"}:
                    continue
                found.append({"phone": phone, "id": str(message.get("id") or ""), "text": text})
    return found


def _send_whatsapp(conn, to: str, body: str) -> bool:
    token = db.setting(conn, "whatsapp_token")
    phone_id = db.setting(conn, "whatsapp_phone_id")
    if not token or not phone_id or not body or not to:
        return False
    payload = json.dumps({
        "messaging_product": "whatsapp",
        "recipient_type": "individual",
        "to": to,
        "type": "text",
        "text": {"preview_url": False, "body": body[:4096]},
    }).encode()
    request = urllib.request.Request(
        f"https://graph.facebook.com/v26.0/{phone_id}/messages",
        data=payload,
        method="POST",
    )
    request.add_header("Authorization", f"Bearer {token}")
    request.add_header("Content-Type", "application/json")
    try:
        with urllib.request.urlopen(request, timeout=20):
            return True
    except urllib.error.HTTPError as error:
        detail = error.read().decode("utf-8", "replace")[:400]
        print(f"WhatsApp send failed: {error.code} {detail}")
    except urllib.error.URLError as error:
        print(f"WhatsApp send failed: {error.reason}")
    return False


def _clean_name(value) -> str:
    name = str(value or "").strip()
    if len(name) < 2:
        raise HTTPException(400, "Enter the person's full name.")
    return name


def _user_fields(body: dict, creating: bool):
    name = _clean_name(body.get("name"))
    username = str(body.get("username") or "").strip().lower()
    if not re.fullmatch(r"[a-z0-9][a-z0-9._-]{2,31}", username):
        raise HTTPException(400, "Usernames use 3 to 32 letters, numbers, dots, or hyphens.")
    password = str(body.get("password") or "")
    if creating and len(password) < 6:
        raise HTTPException(400, "Use a password of at least 6 characters.")
    role = str(body.get("role") or "").strip().lower()
    if role not in {"student", "teacher", "parent", "admin"}:
        raise HTTPException(400, "Choose a student, teacher, parent, or administrator.")
    grade = None
    parent_id = None
    if role == "student":
        try:
            grade = int(body.get("grade"))
        except (TypeError, ValueError):
            grade = 0
        if grade not in (7, 8, 9):
            raise HTTPException(400, "Choose grade 7, 8, or 9.")
        parent_id = str(body.get("parent_id") or "").strip() or None
    return name, username, password, role, grade, parent_id


@app.get("/api/me")
def me(request: Request):
    with db.connect() as conn:
        found = require_person(request, conn)
        if found["role"] == "parent":
            found["children"] = db.children_of(conn, found["id"])
        return found


@app.patch("/api/me")
async def update_me(request: Request):
    body = await request.json()
    with db.connect() as conn:
        actor = require_person(request, conn)
        row = db.person(conn, actor["id"])
        if str(body.get("password") or "").strip():
            current = str(body.get("current_password") or "")
            new = str(body.get("password") or "").strip()
            if not db.verify_password(current, row["password_hash"] if row else ""):
                raise HTTPException(400, "The current password is not correct.")
            if len(new) < 6:
                raise HTTPException(400, "Use a password of at least 6 characters.")
            conn.execute(
                "UPDATE people SET password_hash = ? WHERE id = ?",
                (db.hash_password(new), actor["id"]),
            )
        if "phone" in body:
            phone = _optional_phone(body.get("phone"))
            if phone:
                taken = conn.execute(
                    "SELECT id FROM people WHERE phone = ? AND id <> ?",
                    (phone, actor["id"]),
                ).fetchone()
                if taken:
                    raise HTTPException(400, "That WhatsApp number is already linked to another account.")
            conn.execute("UPDATE people SET phone = ? WHERE id = ?", (phone, actor["id"]))
        conn.commit()
        updated = db.public_person(db.person(conn, actor["id"]))
        if updated["role"] == "parent":
            updated["children"] = db.children_of(conn, updated["id"])
        return updated


@app.get("/api/home")
def home(request: Request):
    with db.connect() as conn:
        actor = require_person(request, conn)
        if actor["role"] == "student":
            return _student_home(conn, actor)
        if actor["role"] == "parent":
            return _parent_home(conn, actor)
        return _staff_home(conn, actor)


@app.get("/api/syllabus")
def syllabus(request: Request):
    with db.connect() as conn:
        found = desk_student(request, conn)
    return {"grade": found["grade"], "terms": curriculum.syllabus(found["grade"]), "current_term": 4}


@app.get("/api/lesson")
def lesson(concept: str, request: Request):
    if concept not in curriculum.NAMES:
        raise HTTPException(404, "That topic is not in the syllabus.")
    with db.connect() as conn:
        student = desk_student(request, conn)
        topic = _topic_for(student["grade"], concept)
        pack = curriculum.lesson(student["grade"], concept)
        sources = INDEX.search(topic["name"] + " " + topic["note"], student["grade"], curriculum.keywords_for(concept))
        explained = chat.is_explained(conn, student["id"], concept)
        conn.commit()
    return {
        "topic": topic,
        "steps": pack["steps"],
        "guides": pack["guides"],
        "mistakes": pack["mistakes"],
        "example": _public_worked(pack["example"]),
        "similar": [],
        "sources": sources,
        "explained": explained,
    }


@app.post("/api/lesson/ready")
async def lesson_ready(request: Request):
    body = await request.json()
    concept = str(body.get("concept") or "").strip()
    if concept not in curriculum.NAMES:
        raise HTTPException(404, "That topic is not in the syllabus.")
    with db.connect() as conn:
        student = desk_student(request, conn)
        chat.mark_explained(conn, student["id"], concept)
        conn.commit()
    return {"explained": True}


@app.post("/api/lesson/quiz")
async def lesson_quiz(request: Request):
    body = await request.json()
    concept = str(body.get("concept") or "").strip()
    if concept not in curriculum.NAMES:
        raise HTTPException(404, "That topic is not in the syllabus.")
    with db.connect() as conn:
        student = desk_student(request, conn)
        if not chat.is_explained(conn, student["id"], concept):
            raise HTTPException(400, "Finish the explanation before the quiz.")
        topic = _topic_for(student["grade"], concept)
        pack = curriculum.lesson(student["grade"], concept)
        questions = db.save_practice(conn, student["id"], topic, pack["practice"][:3])
        conn.commit()
    return {"questions": questions}


@app.get("/api/lesson/teacher")
def lesson_teacher(concept: str, request: Request):
    with db.connect() as conn:
        student = desk_student(request, conn)
        grade, found = _topic_choice(student["grade"], concept)
        return {
            "topic": chat.topic_home(grade, found),
            "messages": chat.topic_messages(conn, student["id"], grade, found),
        }


@app.post("/api/lesson/teacher")
async def lesson_teacher_send(request: Request):
    body = await request.json()
    text = str(body.get("text") or "").strip()
    if not text:
        raise HTTPException(400, "Ask the teacher about this topic.")
    if len(text) > 2000:
        raise HTTPException(400, "That message is too long.")
    with db.connect() as conn:
        student = desk_student(request, conn)
        grade, concept = _topic_choice(student["grade"], body.get("concept"))
        messages = chat.topic_turn(conn, student, grade, concept, text)
        conn.commit()
        home = chat.topic_home(grade, concept)
    return {"topic": home, "messages": messages}


@app.post("/api/ask")
async def ask(request: Request):
    question, concept, upload = await _read_ask(request)
    attachment = None
    extracted = ""
    with db.connect() as conn:
        student = desk_student(request, conn)
        if upload is not None and getattr(upload, "filename", None):
            attachment, extracted = await _store_student_file(upload)
        body = question.strip()
        if not body and extracted:
            body = extracted[:1200]
        if not body:
            raise HTTPException(400, "Write the question, or attach a PDF or photo that includes it.")
        working = body if not extracted else f"{body}\n{extracted[:4000]}"
        judged = curriculum.classify(working, student["grade"], concept or None)
        topic = judged["topic"]
        direct = curriculum.solve_question(working)
        if direct and direct["concept"] != judged["concept"] and not concept:
            judged = curriculum.classify(working, student["grade"], direct["concept"])
            topic = judged["topic"]
        pack = curriculum.lesson(student["grade"], judged["concept"])
        if direct and direct["concept"] != judged["concept"]:
            direct = None
        sources = INDEX.search(working, student["grade"], curriculum.keywords_for(judged["concept"]))
        similar = db.save_practice(conn, student["id"], topic, pack["practice"][:2])
        db.save_question(conn, student["id"], body[:2000], topic["id"], topic["name"], topic.get("term"), attachment)
        db.log_activity(conn, student["id"], "question", topic["id"], topic["name"], topic.get("term"), None)
        conn.commit()
    example = pack["example"]
    return {
        "question": body,
        "attachment": f"/api/files/{attachment}" if attachment else None,
        "read_from_file": bool(extracted),
        "topic": topic,
        "in_grade": judged["in_grade"],
        "confidence": judged["confidence"],
        "reason": judged["reason"],
        "alternatives": judged["alternatives"],
        "steps": pack["steps"],
        "mistakes": pack["mistakes"],
        "direct": _public_worked(direct) if direct else None,
        "example": _public_worked(example),
        "similar": similar,
        "sources": sources,
    }


@app.post("/api/practice/{item_id}/answer")
async def answer_practice(item_id: int, request: Request):
    payload = await request.json()
    given = str(payload.get("answer") or "")
    with db.connect() as conn:
        student = desk_student(request, conn)
        row = conn.execute("SELECT * FROM practice_items WHERE id = ?", (item_id,)).fetchone()
        if not row or row["student_id"] != student["id"]:
            raise HTTPException(404, "That practice question is not on this desk.")
        expected = json.loads(row["accept_json"])
        answer_text = row["answer_text"]
        steps = json.loads(row["steps_json"])
        correct = curriculum.answers_match(given, expected)
        if not row["answered"]:
            conn.execute("UPDATE practice_items SET answered = 1 WHERE id = ?", (item_id,))
            db.log_activity(
                conn,
                student["id"],
                "practice",
                row["topic_id"],
                row["topic_name"],
                row["term"],
                1 if correct else 0,
            )
        conn.commit()
    return {"correct": correct, "answer": answer_text, "steps": steps}


@app.get("/api/progress")
def progress(request: Request):
    with db.connect() as conn:
        student = desk_student(request, conn)
        return db.progress_for(conn, student, include_questions=True)


@app.get("/api/exams")
def exams(request: Request):
    with db.connect() as conn:
        found = require_person(request, conn)
        student_id = _query_id(request, "student_id")
        if found["role"] == "student" or (student_id and found["role"] in {"teacher", "admin"}):
            student = found if found["role"] == "student" else person_in_role(conn, student_id, "student")
            return {"grade": student["grade"], "papers": db.exam_list(conn, student["id"], student["grade"])}
        if found["role"] == "parent":
            reports = []
            for child in db.children_of(conn, found["id"]):
                reports.append({
                    "student": {"id": child["id"], "name": child["name"], "grade": child["grade"]},
                    "papers": db.exam_list(conn, child["id"], child["grade"]),
                })
            return {"children": reports}
        papers = []
        for grade in (7, 8, 9):
            for term in (1, 2, 3, 4):
                papers.append({"id": f"g{grade}-t{term}", "grade": grade, "term": term, "total": 50, "minutes": 60})
        return {"papers": papers}


@app.get("/api/exams/{paper_id}")
def exam_paper(paper_id: str, request: Request):
    grade, term = _parse_paper(paper_id)
    with db.connect() as conn:
        found = require_person(request, conn)
        student_id = _query_id(request, "student_id")
        viewing = bool(student_id) and found["role"] in {"teacher", "admin"}
        if viewing:
            student = person_in_role(conn, student_id, "student")
            if student["grade"] != grade:
                raise HTTPException(403, "This paper is for another grade.")
            reveal = False
            latest = _latest_result(conn, student["id"], paper_id)
        else:
            reveal = found["role"] in {"teacher", "admin"}
            if found["role"] == "student" and found["grade"] != grade:
                raise HTTPException(403, "This paper is for another grade.")
            latest = _latest_result(conn, found["id"], paper_id) if found["role"] == "student" else None
        questions = _paper(grade, term)
        owner_id = None
        if viewing:
            owner_id = student["id"]
        elif found["role"] == "student":
            owner_id = found["id"]
        return {
            "id": paper_id,
            "grade": grade,
            "term": term,
            "title": "Mathematics",
            "minutes": 60,
            "total": 50,
            "instructions": [
                "One question is shown at a time. Use Previous and Next question to move.",
                "Write one step on each line. Add a line when the method needs more room.",
                "Hint shows a method clue. It does not give the answer.",
            ],
            "questions": [_public_exam_question(item, reveal) for item in questions],
            "latest": latest,
            "draft": db.load_draft(conn, owner_id, paper_id) if owner_id else None,
        }


@app.post("/api/exams/{paper_id}/submit")
async def submit_exam(paper_id: str, request: Request):
    grade, term = _parse_paper(paper_id)
    payload = await request.json()
    answers = payload.get("answers") or {}
    working = payload.get("working") or {}
    with db.connect() as conn:
        student = desk_student(request, conn)
        if student["grade"] != grade:
            raise HTTPException(403, "This paper is for another grade.")
        questions = _paper(grade, term)
        detail = []
        score = 0
        for question in questions:
            given = str(answers.get(question["id"], "") or "")
            steps = db.working_steps(working.get(question["id"]))
            marked = curriculum.mark_question(question, given, steps)
            score += marked["awarded"]
            detail.append({
                "id": question["id"],
                "prompt": question["prompt"],
                "topic": question["topic"],
                "given": given,
                "working": steps,
                "answer": question["accept"][0],
                "memo": question["memo"],
                "marks": question["marks"],
                **marked,
            })
            db.log_activity(
                conn,
                student["id"],
                "exam",
                question["topic_id"],
                question["topic"],
                term,
                1 if marked["awarded"] == question["marks"] else 0,
            )
        conn.execute(
            """
            INSERT INTO exam_results
                (student_id, paper_id, grade, term, score, total, detail_json, submitted_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (student["id"], paper_id, grade, term, score, 50, json.dumps(detail), db.now()),
        )
        db.delete_draft(conn, student["id"], paper_id)
        conn.commit()
    return {"score": score, "total": 50, "questions": detail}


@app.put("/api/exams/{paper_id}/draft")
async def save_exam_draft(paper_id: str, request: Request):
    _parse_paper(paper_id)
    body = await request.json()
    answers = body.get("answers") if isinstance(body.get("answers"), dict) else {}
    working = body.get("working") if isinstance(body.get("working"), dict) else {}
    try:
        index = int(body.get("index") or 0)
    except (TypeError, ValueError):
        index = 0
    with db.connect() as conn:
        student = desk_student(request, conn)
        db.save_draft(conn, student["id"], paper_id, max(0, index), answers, working)
        conn.commit()
        return db.load_draft(conn, student["id"], paper_id)


@app.get("/api/exams/{paper_id}/script/{student_id}")
def exam_script(paper_id: str, student_id: str, request: Request):
    with db.connect() as conn:
        found = require_person(request, conn)
        if found["role"] == "student" and found["id"] != student_id:
            raise HTTPException(403, "This script belongs to another student.")
        if found["role"] == "parent":
            child_ids = {child["id"] for child in db.children_of(conn, found["id"])}
            if student_id not in child_ids:
                raise HTTPException(403, "This script belongs to another student.")
        result = _latest_result(conn, student_id, paper_id)
        if not result:
            raise HTTPException(404, "This paper has not been written yet.")
        if found["role"] == "parent":
            result = {key: result[key] for key in ("score", "total", "submitted_at")}
        return result


@app.get("/api/class")
def class_view(request: Request):
    with db.connect() as conn:
        require_staff(request, conn)
        return {"students": db.class_overview(conn)}


@app.get("/api/memos/gaps")
def memo_gaps(request: Request):
    with db.connect() as conn:
        require_staff(request, conn)
        return {"gaps": chat.week_gaps(conn)}


@app.get("/api/memos")
def memo_list(request: Request):
    with db.connect() as conn:
        require_staff(request, conn)
        rows = conn.execute(
            """
            SELECT id, grade, prompt, answer, steps, created_at
              FROM memos
             ORDER BY id DESC
            """
        ).fetchall()
    return {"memos": [dict(row) for row in rows]}


@app.post("/api/memos")
async def memo_add(request: Request):
    body = await request.json()
    prompt = str(body.get("prompt") or "").strip()
    answer = str(body.get("answer") or "").strip()
    steps = str(body.get("steps") or "").strip()
    raw_grade = body.get("grade")
    grade = int(raw_grade) if str(raw_grade or "").isdigit() else None
    if grade not in {None, 7, 8, 9}:
        raise HTTPException(400, "Choose Grade 7, 8, 9, or all grades.")
    if len(prompt) < 12:
        raise HTTPException(400, "Write the full question.")
    if not answer:
        raise HTTPException(400, "Write the correct answer.")
    if len(prompt) > 2000 or len(answer) > 500 or len(steps) > 1000:
        raise HTTPException(400, "That memorandum is too long.")
    with db.connect() as conn:
        require_staff(request, conn)
        conn.execute(
            """
            INSERT INTO memos (grade, prompt, answer, steps, created_at)
            VALUES (?, ?, ?, ?, ?)
            """,
            (grade, prompt, answer, steps, db.now()),
        )
        conn.commit()
        row = conn.execute(
            "SELECT id, grade, prompt, answer, steps, created_at FROM memos ORDER BY id DESC LIMIT 1"
        ).fetchone()
    return dict(row)


@app.delete("/api/memos/{memo_id}")
def memo_delete(memo_id: int, request: Request):
    with db.connect() as conn:
        require_staff(request, conn)
        conn.execute("DELETE FROM memos WHERE id = ?", (memo_id,))
        conn.commit()
    return {"ok": True}


@app.get("/api/curriculum")
def curriculum_status(request: Request):
    with db.connect() as conn:
        require_staff(request, conn)
        documents = conn.execute(
            """
            SELECT id, title, kind, grade, pages, chunk_count, source, file_kind, trained_at, filename
              FROM documents
             ORDER BY source, grade, title
            """
        ).fetchall()
    return {"documents": [dict(row) for row in documents], "coverage": _coverage()}


@app.get("/api/curriculum/lesson")
def curriculum_lesson(grade: int, concept: str, request: Request):
    with db.connect() as conn:
        require_staff(request, conn)
    grade, concept = _topic_choice(grade, concept)
    topic = _topic_for(grade, concept)
    pack = curriculum.lesson(grade, concept)
    return {
        "topic": topic,
        "steps": pack["steps"],
        "guides": pack["guides"],
        "mistakes": pack["mistakes"],
        "example": _public_worked(pack["example"]),
    }


def _topic_choice(grade_raw, concept_raw) -> tuple[int, str]:
    try:
        grade = int(grade_raw)
    except (TypeError, ValueError):
        raise HTTPException(400, "Choose a grade.")
    concept = str(concept_raw or "").strip()
    if not chat.topic_home(grade, concept):
        raise HTTPException(404, "That topic is not in this grade.")
    return grade, concept


@app.get("/api/curriculum/topic-chat")
def topic_chat_history(request: Request):
    grade, concept = _topic_choice(request.query_params.get("grade"), request.query_params.get("concept"))
    with db.connect() as conn:
        person = require_staff(request, conn)
        return {
            "topic": chat.topic_home(grade, concept),
            "messages": chat.topic_messages(conn, person["id"], grade, concept),
        }


@app.post("/api/curriculum/topic-chat")
async def topic_chat_send(request: Request):
    body = await request.json()
    grade, concept = _topic_choice(body.get("grade"), body.get("concept"))
    text = str(body.get("text") or "").strip()
    if not text:
        raise HTTPException(400, "Write a question about this topic.")
    if len(text) > 2000:
        raise HTTPException(400, "That message is too long.")
    with db.connect() as conn:
        person = require_staff(request, conn)
        messages = chat.topic_turn(conn, person, grade, concept, text)
        conn.commit()
        home = chat.topic_home(grade, concept)
    return {"topic": home, "messages": messages}


@app.post("/api/curriculum/train")
def train(request: Request):
    with db.connect() as conn:
        require_staff(request, conn)
        summary = indexer.train_library(conn, [db.UPLOADS, db.MATERIAL])
        rows = conn.execute("SELECT id, stored_path FROM documents WHERE source = 'material'").fetchall()
        removed = 0
        for row in rows:
            if not Path(row["stored_path"]).exists():
                conn.execute("DELETE FROM chunks WHERE document_id = ?", (row["id"],))
                conn.execute("DELETE FROM documents WHERE id = ?", (row["id"],))
                removed += 1
        conn.commit()
        summary["removed"] = removed
    reload_index()
    return summary


@app.post("/api/curriculum/upload")
async def upload_material(request: Request):
    form = await request.form()
    upload = form.get("file")
    description = str(form.get("description") or "").strip()
    grade_raw = str(form.get("grade") or "").strip()
    grade = int(grade_raw) if grade_raw in {"7", "8", "9"} else None
    if upload is None or not getattr(upload, "filename", None):
        raise HTTPException(400, "Choose a PDF or an image.")
    suffix = Path(upload.filename).suffix.lower()
    if suffix not in {".pdf", ".png", ".jpg", ".jpeg", ".webp"}:
        raise HTTPException(400, "Use a PDF or an image.")
    if suffix != ".pdf" and len(description) < 10:
        raise HTTPException(400, "For an image, describe what it teaches so it can be trained.")
    data = await upload.read()
    if len(data) > 20 * 1024 * 1024:
        raise HTTPException(400, "That file is larger than 20 MB.")
    with db.connect() as conn:
        require_staff(request, conn)
    stored = db.UPLOADS / f"{uuid4().hex}{suffix}"
    stored.write_bytes(data)
    with db.connect() as conn:
        result = indexer.train_upload(
            conn,
            stored,
            grade=grade,
            description=description,
            original_name=upload.filename,
        )
    reload_index()
    return result


@app.get("/api/family")
def family(request: Request):
    with db.connect() as conn:
        actor = require_person(request, conn)
        if actor["role"] == "parent":
            parent = actor
        elif actor["role"] == "admin":
            parent_id = _query_id(request, "parent_id")
            if not parent_id:
                raise HTTPException(400, "Choose a parent.")
            parent = person_in_role(conn, parent_id, "parent")
        else:
            raise HTTPException(403, "This view is for a different role.")
        reports = []
        for child in db.children_of(conn, parent["id"]):
            report = db.progress_for(conn, child)
            report["week_note"] = _week_note(report)
            reports.append(report)
        return {
            "parent": parent["name"],
            "phone_ready": bool(parent.get("phone")),
            "whatsapp_ready": bool(db.setting(conn, "whatsapp_token") and db.setting(conn, "whatsapp_phone_id")),
            "children": reports,
        }


@app.post("/api/family/week")
def send_family_week(request: Request):
    with db.connect() as conn:
        actor = require_person(request, conn)
        if actor["role"] == "parent":
            parent = actor
        elif actor["role"] == "admin":
            parent_id = _query_id(request, "parent_id")
            if not parent_id:
                raise HTTPException(400, "Choose a parent.")
            parent = person_in_role(conn, parent_id, "parent")
        else:
            raise HTTPException(403, "This view is for a different role.")
        if not parent.get("phone"):
            raise HTTPException(400, "Add a WhatsApp number under Account first.")
        notes = []
        for child in db.children_of(conn, parent["id"]):
            report = db.progress_for(conn, child)
            notes.append(f"{child['name']}\n{_week_note(report)}")
        sent = _send_whatsapp(conn, parent["phone"], "\n\n".join(notes))
        if not sent:
            raise HTTPException(400, "The WhatsApp line is not connected yet. The note stays on this page.")
        return {"sent": True}


def _week_note(report: dict) -> str:
    week = report["week"]
    count = week["questions"]
    note = f"This week: {count} question{'' if count == 1 else 's'}."
    if week["practised"]:
        note += f" {week['correct']} of {week['practised']} answers correct."
    written = [paper for paper in report["exams"] if paper["score"] is not None]
    if written:
        latest = max(written, key=lambda paper: paper.get("submitted_at") or "")
        note += f" Latest paper: Term {latest['term']}, {latest['score']}/{latest['total']}."
    else:
        note += " No term paper yet."
    ready = report.get("ready") or []
    if len(ready) == 1:
        note += f" {ready[0]['name']} is ready."
    elif ready:
        note += f" Ready: {', '.join(item['name'] for item in ready[:3])}."
    if report["focus"]:
        note += f" Practise {report['focus'][0]['name']}."
    return note


@app.get("/api/files/{name}")
def uploaded_file(name: str):
    if not re.fullmatch(r"[a-f0-9]{32}\.(pdf|png|jpg|jpeg|webp)", name):
        raise HTTPException(404, "File not found.")
    path = db.UPLOADS / name
    if not path.exists():
        raise HTTPException(404, "File not found.")
    return FileResponse(path)


def _topic_for(grade: int, concept: str) -> dict:
    if curriculum.term_of(grade, concept):
        return curriculum.describe(grade, concept)
    home = curriculum.first_home(concept)
    if not home:
        raise HTTPException(404, "That topic is not in the syllabus.")
    return curriculum.describe(home[0], concept)


def _public_worked(item: dict | None) -> dict | None:
    if not item:
        return None
    return {"prompt": item.get("prompt"), "steps": item["steps"], "answer": item["answer"]}


def _paper(grade: int, term: int) -> list[dict]:
    key = (grade, term)
    if key not in PAPERS:
        PAPERS[key] = curriculum.paper_questions(grade, term)
    return PAPERS[key]


def _parse_paper(paper_id: str) -> tuple[int, int]:
    match = re.fullmatch(r"g([789])-t([1-4])", paper_id)
    if not match:
        raise HTTPException(404, "That paper does not exist.")
    return int(match.group(1)), int(match.group(2))


def _exam_hint(item: dict) -> str:
    return curriculum.exam_hint(item)


def _public_exam_question(item: dict, reveal: bool) -> dict:
    data = {
        "id": item["id"],
        "prompt": item["prompt"],
        "marks": item["marks"],
        "topic": item["topic"],
        "hint": _exam_hint(item),
    }
    if reveal:
        data["answer"] = item["accept"][0]
        data["memo"] = item["memo"]
    return data


def _latest_result(conn, student_id: str, paper_id: str) -> dict | None:
    row = conn.execute(
        """
        SELECT score, total, detail_json, submitted_at
          FROM exam_results
         WHERE student_id = ? AND paper_id = ?
         ORDER BY id DESC
         LIMIT 1
        """,
        (student_id, paper_id),
    ).fetchone()
    if not row:
        return None
    return {
        "score": row["score"],
        "total": row["total"],
        "submitted_at": row["submitted_at"],
        "questions": json.loads(row["detail_json"]),
    }


def _coverage() -> list[dict]:
    global COVERAGE
    if COVERAGE is not None:
        return COVERAGE
    rows = []
    for grade in (7, 8, 9):
        for term, concepts in curriculum.PLACEMENT[grade].items():
            for concept in concepts:
                phrases = [phrase for phrase, weight in curriculum.PHRASES[concept] if weight >= 5][:4]
                count = 0
                for passage in INDEX.passages:
                    passage_grade = passage["grade"]
                    if passage_grade not in (None, grade):
                        continue
                    text = passage["text"].lower()
                    if any(phrase in text for phrase in phrases):
                        count += 1
                rows.append({
                    "grade": grade,
                    "term": term,
                    "name": curriculum.NAMES[concept],
                    "concept": concept,
                    "passages": count,
                })
    COVERAGE = rows
    return rows


def _optional_int(value) -> int | None:
    if value is None:
        return None
    text = str(value).strip()
    return int(text) if text.isdigit() else None


async def _read_chat(request: Request) -> dict:
    content_type = request.headers.get("content-type", "")
    empty = {"text": "", "data": b"", "mime": "", "kind": "", "purpose": "", "chat_id": None, "filename": ""}
    if "multipart/form-data" not in content_type:
        payload = await request.json()
        return {
            **empty,
            "text": str(payload.get("text") or "").strip(),
            "purpose": str(payload.get("purpose") or ""),
            "chat_id": _optional_int(payload.get("chat_id")),
        }
    form = await request.form()
    text = str(form.get("text") or "").strip()
    purpose = str(form.get("purpose") or "")
    requested = _optional_int(form.get("chat_id"))
    upload = form.get("file") or form.get("image") or form.get("audio") or form.get("document")
    if upload is None or not getattr(upload, "filename", None):
        return {**empty, "text": text, "purpose": purpose, "chat_id": requested}
    filename = str(upload.filename or "file")
    mime = (getattr(upload, "content_type", "") or "").split(";")[0].strip().lower()
    suffix = Path(filename).suffix.lower()
    data = await upload.read()
    if not data:
        raise HTTPException(400, "That file was empty.")
    if suffix == ".pdf" or mime == "application/pdf":
        if len(data) > 20 * 1024 * 1024:
            raise HTTPException(400, "That document is larger than 20 MB.")
        return {"text": text, "data": data, "mime": "application/pdf", "kind": "document", "purpose": purpose, "chat_id": requested, "filename": filename}
    if mime.startswith("audio/") or suffix in {".webm", ".ogg", ".mp3", ".wav", ".m4a", ".mp4"}:
        if len(data) > 8 * 1024 * 1024:
            raise HTTPException(400, "That voice note is larger than 8 MB.")
        audio_mime = mime if mime.startswith("audio/") else "audio/webm"
        return {"text": text, "data": data, "mime": audio_mime, "kind": "audio", "purpose": purpose, "chat_id": requested, "filename": filename}
    if mime in {"image/png", "image/jpeg", "image/webp", "image/gif"} or suffix in {".png", ".jpg", ".jpeg", ".webp", ".gif"}:
        if len(data) > 8 * 1024 * 1024:
            raise HTTPException(400, "That image is larger than 8 MB.")
        image_mime = mime if mime.startswith("image/") else "image/jpeg"
        return {"text": text, "data": data, "mime": image_mime, "kind": "image", "purpose": purpose, "chat_id": requested, "filename": filename}
    raise HTTPException(400, "Attach a photo, a PDF, or a voice note.")


def _pdf_text(data: bytes) -> str:
    path = db.UPLOADS / f"{uuid4().hex}.pdf"
    path.write_bytes(data)
    try:
        reader = PdfReader(str(path))
        parts = []
        for page in reader.pages[:6]:
            parts.append(page.extract_text() or "")
        return re.sub(r"\s+", " ", " ".join(parts)).strip()[:2000]
    except Exception:
        return ""
    finally:
        path.unlink(missing_ok=True)


async def _read_ask(request: Request):
    content_type = request.headers.get("content-type", "")
    if "multipart/form-data" in content_type:
        form = await request.form()
        return str(form.get("question") or ""), str(form.get("concept") or ""), form.get("file")
    payload = await request.json()
    return str(payload.get("question") or ""), str(payload.get("concept") or ""), None


async def _store_student_file(upload) -> tuple[str | None, str]:
    suffix = Path(upload.filename).suffix.lower()
    if suffix not in {".pdf", ".png", ".jpg", ".jpeg", ".webp"}:
        raise HTTPException(400, "Attach a PDF or an image.")
    data = await upload.read()
    if len(data) > 20 * 1024 * 1024:
        raise HTTPException(400, "That file is larger than 20 MB.")
    name = f"{uuid4().hex}{suffix}"
    path = db.UPLOADS / name
    path.write_bytes(data)
    extracted = ""
    if suffix == ".pdf":
        try:
            reader = PdfReader(str(path))
            parts = []
            for page in reader.pages[:4]:
                parts.append(page.extract_text() or "")
            extracted = re.sub(r"\s+", " ", " ".join(parts)).strip()
        except Exception:
            extracted = ""
    return name, extracted


def _percent(value) -> str:
    if value is None:
        return "Not yet"
    return f"{round(value * 100)}%"


def _draft_spot(student: dict, draft: dict) -> tuple[int, int, int]:
    paper_id = str(draft["paper_id"])
    term = int(paper_id.split("-t")[-1])
    grade = student["grade"]
    if len(paper_id) > 1 and paper_id[0] == "g" and paper_id[1].isdigit():
        grade = int(paper_id[1])
    total = len(_paper(grade, term)) or 1
    index = min(total, int(draft["question_index"]) + 1)
    return term, index, total


def _student_home(conn, student: dict) -> dict:
    report = db.progress_for(conn, student)
    draft = db.latest_draft(conn, student["id"])
    notes = db.attention_notes(report, draft)
    moves = []
    if draft:
        term, index, total = _draft_spot(student, draft)
        nxt = {
            "label": f"Term {term}, question {index}",
            "detail": f"Question {index} of {total}. The paper opens where you stopped.",
            "workspace": "desk",
            "section": "exams",
            "paper_id": draft["paper_id"],
            "done": index,
            "total": total,
        }
        moves.append({
            "title": f"Term {term} paper",
            "detail": f"Still open, on question {index} of {total}.",
            "workspace": "desk",
            "section": "exams",
            "paper_id": draft["paper_id"],
            "done": index,
            "total": total,
        })
    else:
        unwritten = next((paper for paper in report["exams"] if paper["score"] is None), None)
        if unwritten:
            nxt = {
                "label": f"Term {unwritten['term']} paper",
                "detail": "50 marks. One question at a time, starting at question 1.",
                "workspace": "desk",
                "section": "exams",
                "paper_id": unwritten["id"],
            }
        elif report["focus"]:
            item = report["focus"][0]
            nxt = {
                "label": item["name"],
                "detail": f"{item['reason']} Ask stays on this topic until you choose anything.",
                "workspace": "desk",
                "section": "chat",
                "concept": item["concept"],
            }
        else:
            nxt = {
                "label": "Ask a question",
                "detail": "You get the answer, the steps, and one more question.",
                "workspace": "desk",
                "section": "chat",
            }
    if report["week"]["questions"] == 0:
        moves.append({
            "title": "This week",
            "detail": "No questions yet. Open a topic and try the quiz.",
            "workspace": "learn",
            "section": "learn",
        })
    for item in report["focus"]:
        if item["attempted"] >= 2 and (item["accuracy"] or 0) < 0.6:
            moves.append({
                "title": item["name"],
                "detail": f"{item['reason']} Open the lesson and try the quiz.",
                "workspace": "learn",
                "section": "learn",
                "concept": item["concept"],
                "done": item["correct"],
                "total": item["attempted"],
            })
    focus = report["focus"][0] if report["focus"] else None
    return {
        "next": nxt,
        "attention": [{"name": student["name"], "detail": note} for note in notes],
        "moves": moves,
        "stats": [
            {"value": report["week"]["questions"], "label": "Questions this week", "workspace": "desk", "section": "progress"},
            {"value": _percent(report["week"]["accuracy"]), "label": "Accuracy this week", "workspace": "desk", "section": "progress"},
            {
                "value": focus["name"] if focus else "None yet",
                "label": "Focus",
                "workspace": "learn",
                "section": "learn",
                **({"concept": focus["concept"]} if focus else {}),
            },
        ],
    }


def _parent_moves(conn, child: dict) -> tuple[list[dict], dict]:
    report = db.progress_for(conn, child)
    items = []
    draft = db.latest_draft(conn, child["id"])
    first = child["name"].split()[0]
    if draft:
        term, index, total = _draft_spot(child, draft)
        items.append({
            "title": f"Term {term} paper",
            "detail": f"Still open, on question {index} of {total}. The questions stay with {first}.",
            "workspace": "family",
            "section": "exams",
            "student_id": child["id"],
            "done": index,
            "total": total,
        })
    if report["week"]["questions"] == 0:
        items.append({
            "title": "This week",
            "detail": "No questions yet. Open the weekly note.",
            "workspace": "family",
            "section": "progress",
            "student_id": child["id"],
        })
    for item in report["focus"]:
        if item["attempted"] >= 2 and (item["accuracy"] or 0) < 0.6:
            items.append({
                "title": item["name"],
                "detail": f"{item['reason']} See it on This week.",
                "workspace": "family",
                "section": "progress",
                "student_id": child["id"],
                "done": item["correct"],
                "total": item["attempted"],
            })
    return items, report


def _parent_home(conn, parent: dict) -> dict:
    attention = []
    sentences = []
    groups = []
    questions = 0
    for child in db.children_of(conn, parent["id"]):
        items, report = _parent_moves(conn, child)
        draft = db.latest_draft(conn, child["id"])
        notes = db.attention_notes(report, draft)
        questions += report["week"]["questions"]
        written = [paper for paper in report["exams"] if paper["score"] is not None]
        sentence = f"Asked {report['week']['questions']} question{'s' if report['week']['questions'] != 1 else ''} this week."
        if written:
            latest = written[-1]
            sentence += f" Latest paper: Term {latest['term']} · {latest['score']}/{latest['total']}."
        sentences.append({"name": child["name"], "detail": sentence})
        for note in notes:
            attention.append({"name": child["name"], "detail": note})
        if items:
            groups.append({
                "id": child["id"],
                "name": child["name"],
                "grade": child["grade"],
                "items": items,
            })
    if groups:
        first = groups[0]["items"][0]
        nxt = {
            "label": groups[0]["name"],
            "detail": f"{first['title']}. {first['detail']}",
            "workspace": first["workspace"],
            "section": first["section"],
            "student_id": first["student_id"],
        }
    elif sentences:
        nxt = {
            "label": sentences[0]["name"],
            "detail": sentences[0]["detail"],
            "workspace": "family",
            "section": "progress",
        }
    else:
        nxt = {
            "label": "No children linked",
            "detail": "An administrator links a student to this parent.",
            "workspace": "family",
            "section": "progress",
        }
    return {
        "next": nxt,
        "attention": attention,
        "groups": groups,
        "stats": [
            {"value": len(sentences), "label": "Children" if len(sentences) != 1 else "Child"},
            {"value": questions, "label": "Questions this week"},
            {"value": sentences[0]["name"] if sentences else "None yet", "label": "First child"},
        ],
    }


def _staff_moves(conn, student: dict) -> list[dict]:
    items = []
    draft = db.latest_draft(conn, student["id"])
    if draft:
        term, index, total = _draft_spot(student, draft)
        items.append({
            "title": f"Term {term} paper",
            "detail": f"Still open, on question {index} of {total}.",
            "workspace": "desk",
            "section": "exams",
            "paper_id": draft["paper_id"],
            "student_id": student["id"],
            "done": index,
            "total": total,
        })
    if student["week"]["questions"] == 0:
        items.append({
            "title": "This week",
            "detail": "No questions yet. Open a topic.",
            "workspace": "desk",
            "section": "learn",
            "student_id": student["id"],
        })
    for item in student["focus"]:
        if item["attempted"] >= 2 and (item["accuracy"] or 0) < 0.6:
            items.append({
                "title": item["name"],
                "detail": f"{item['reason']} Open the lesson.",
                "workspace": "desk",
                "section": "learn",
                "concept": item["concept"],
                "student_id": student["id"],
                "done": item["correct"],
                "total": item["attempted"],
            })
    return items


def _staff_home(conn, actor: dict) -> dict:
    students = db.class_overview(conn)
    attention = []
    groups = []
    questions = 0
    marked = 0
    for student in students:
        questions += student["week"]["questions"]
        marked += len([paper for paper in student["exams"] if paper["score"] is not None])
        for note in student["attention"]:
            attention.append({"name": student["name"], "detail": note})
        items = _staff_moves(conn, student)
        if items:
            groups.append({
                "id": student["id"],
                "name": student["name"],
                "grade": student["grade"],
                "items": items,
            })
    if actor["role"] == "admin":
        line = _whatsapp_public(conn)
        gemini = bool(db.setting(conn, "gemini_api_key"))
        ready = bool(line["token_set"] and line["phone_number_id"])
        if not ready:
            nxt = {
                "label": "Finish the WhatsApp line",
                "detail": "Add the phone number ID and access token before live messages can be sent.",
                "workspace": "school",
                "section": "whatsapp",
            }
        elif not gemini:
            nxt = {
                "label": "Add the Gemini key",
                "detail": "Conversation stays on the curriculum until a key is saved.",
                "workspace": "school",
                "section": "whatsapp",
            }
        elif groups:
            first = groups[0]["items"][0]
            nxt = {
                "label": groups[0]["name"],
                "detail": f"{first['title']}. {first['detail']}",
                "workspace": first["workspace"],
                "section": first["section"],
                "paper_id": first.get("paper_id", ""),
                "concept": first.get("concept", ""),
                "student_id": first["student_id"],
            }
        else:
            nxt = {
                "label": "Class is up to date",
                "detail": "No student is waiting on a weak topic or an unfinished paper.",
                "workspace": "class",
                "section": "class",
            }
        stats = [
            {"value": len(students), "label": "Students"},
            {"value": questions, "label": "Questions this week"},
            {"value": "Ready" if ready else "Not set", "label": "WhatsApp line"},
            {"value": "Saved" if gemini else "Missing", "label": "Gemini key"},
        ]
    else:
        if groups:
            first = groups[0]["items"][0]
            nxt = {
                "label": groups[0]["name"],
                "detail": f"{first['title']}. {first['detail']}",
                "workspace": first["workspace"],
                "section": first["section"],
                "paper_id": first.get("paper_id", ""),
                "concept": first.get("concept", ""),
                "student_id": first["student_id"],
            }
        else:
            nxt = {
                "label": "Class is up to date",
                "detail": "No student is waiting on a weak topic or an unfinished paper.",
                "workspace": "class",
                "section": "class",
            }
        stats = [
            {"value": questions, "label": "Questions this week"},
            {"value": len(students), "label": "Students"},
            {"value": marked, "label": "Papers marked"},
        ]
    return {"next": nxt, "attention": attention[:8], "groups": groups, "stats": stats}


@app.get("/")
def root():
    index = DIST / "index.html"
    if index.exists():
        return FileResponse(index)
    return JSONResponse({"detail": "The interface has not been built yet."}, status_code=503)


if DIST.exists():
    app.mount("/assets", StaticFiles(directory=DIST / "assets"), name="assets")


@app.get("/{full_path:path}")
def frontend(full_path: str):
    if full_path.startswith("api"):
        raise HTTPException(404, "Not found.")
    candidate = DIST / full_path
    if full_path and candidate.is_file():
        return FileResponse(candidate)
    index = DIST / "index.html"
    if index.exists():
        return FileResponse(index)
    raise HTTPException(503, "The interface has not been built yet.")
