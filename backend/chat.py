"""Conversation used by the desk chat and by WhatsApp."""

from __future__ import annotations

import contextvars
import json
import re
from contextlib import contextmanager

import curriculum
import db
import grok
import indexer

CURRENT_TERM = 4
_index = None
_GENERIC = {
    "about", "also", "answer", "been", "calculate", "calculation", "each", "example",
    "exercise", "figure", "find", "from", "grade", "have", "into", "learners", "maths",
    "mathematics", "more", "number", "numbers", "only", "page", "please", "question",
    "students", "such", "table", "term", "than", "that", "their", "then", "there",
    "these", "they", "this", "those", "used", "using", "what", "when", "where",
    "which", "will", "with", "write", "your", "divide", "divided", "division",
    "multiply", "multiple", "multiplication", "times", "product", "subtract",
    "minus", "difference", "plus", "total",
}


_active_chat: contextvars.ContextVar[int | None] = contextvars.ContextVar("desk_chat", default=None)


def bind_index(index) -> None:
    """Use the passages loaded at startup when a chat reply is built."""
    global _index
    _index = index


def history(conn, student_id: str, limit: int = 80, before: int | None = None, chat_id: int | None = None) -> list[dict]:
    chosen = chat_id if chat_id is not None else _active_chat.get()
    where = "student_id = ?"
    params: list = [student_id]
    if chosen:
        where += " AND chat_id = ?"
        params.append(chosen)
    if before:
        where += " AND id < ?"
        params.append(before)
    params.append(limit)
    rows = conn.execute(
        f"""
        SELECT id, direction, body, source, created_at
          FROM (
            SELECT id, direction, body, source, created_at
              FROM chat_messages
             WHERE {where}
             ORDER BY id DESC
             LIMIT ?
          )
         ORDER BY id ASC
        """,
        tuple(params),
    ).fetchall()
    return [dict(row) for row in rows]


def history_page(conn, student_id: str, limit: int = 80, before: int | None = None, chat_id: int | None = None) -> tuple[list[dict], int]:
    rows = history(conn, student_id, limit=limit, before=before, chat_id=chat_id)
    earlier = 0
    if rows:
        where = "student_id = ? AND id < ?"
        params: list = [student_id, rows[0]["id"]]
        chosen = chat_id if chat_id is not None else _active_chat.get()
        if chosen:
            where += " AND chat_id = ?"
            params.append(chosen)
        earlier = conn.execute(
            f"SELECT COUNT(*) AS n FROM chat_messages WHERE {where}",
            tuple(params),
        ).fetchone()["n"]
    return rows, earlier


def _usable_title(text: str) -> str:
    line = re.sub(r"\s+", " ", str(text or "")).strip()
    line = re.sub(r"(?i)^image question:\s*", "", line)
    if len(line) < 12:
        return ""
    return _clip_title(line)


def _clip_title(text: str) -> str:
    line = re.sub(r"\s+", " ", str(text or "")).strip()
    line = re.sub(r"(?i)^image question:\s*", "", line)
    if not line:
        return "New chat"
    if len(line) > 42:
        return line[:41].rstrip() + "…"
    return line


def open_chat(conn, student_id: str, chat_id: int | None = None, seed: str = "", create: bool = False) -> int:
    """Return a chat the student owns. A missing id continues the latest chat, or starts one."""
    if chat_id:
        row = conn.execute(
            "SELECT id, title FROM chats WHERE id = ? AND student_id = ?",
            (chat_id, student_id),
        ).fetchone()
        if not row:
            chat_id = None
        else:
            title = row["title"]
            usable = _usable_title(seed)
            if title == "New chat" and usable:
                conn.execute(
                    "UPDATE chats SET title = ?, updated_at = ? WHERE id = ?",
                    (usable, db.now(), row["id"]),
                )
            else:
                conn.execute("UPDATE chats SET updated_at = ? WHERE id = ?", (db.now(), row["id"]))
            return row["id"]
    if not create:
        latest = conn.execute(
            """
            SELECT id, title FROM chats
             WHERE student_id = ?
             ORDER BY updated_at DESC, id DESC
             LIMIT 1
            """,
            (student_id,),
        ).fetchone()
        if latest:
            usable = _usable_title(seed)
            if latest["title"] == "New chat" and usable:
                conn.execute(
                    "UPDATE chats SET title = ?, updated_at = ? WHERE id = ?",
                    (usable, db.now(), latest["id"]),
                )
            else:
                conn.execute(
                    "UPDATE chats SET updated_at = ? WHERE id = ?",
                    (db.now(), latest["id"]),
                )
            return latest["id"]
    title = _usable_title(seed) or "New chat"
    stamp = db.now()
    conn.execute(
        """
        INSERT INTO chats (student_id, title, created_at, updated_at)
        VALUES (?, ?, ?, ?)
        """,
        (student_id, title, stamp, stamp),
    )
    return conn.execute("SELECT MAX(id) AS id FROM chats WHERE student_id = ?", (student_id,)).fetchone()["id"]


@contextmanager
def bound_chat(conn, student_id: str, chat_id: int | None = None, seed: str = "", create: bool = False):
    chosen = open_chat(conn, student_id, chat_id, seed, create=create)
    token = _active_chat.set(chosen)
    try:
        yield chosen
    finally:
        _active_chat.reset(token)


def delete_chat(conn, student_id: str, chat_id: int) -> bool:
    row = conn.execute(
        "SELECT id FROM chats WHERE id = ? AND student_id = ?",
        (chat_id, student_id),
    ).fetchone()
    if not row:
        return False
    conn.execute(
        "DELETE FROM chat_messages WHERE chat_id = ? AND student_id = ?",
        (chat_id, student_id),
    )
    conn.execute("DELETE FROM chats WHERE id = ? AND student_id = ?", (chat_id, student_id))
    return True


def list_chats(conn, student_id: str) -> list[dict]:
    rows = conn.execute(
        """
        SELECT id, title, created_at, updated_at
          FROM chats
         WHERE student_id = ?
         ORDER BY updated_at DESC, id DESC
        """,
        (student_id,),
    ).fetchall()
    return [dict(row) for row in rows]


def suggestions_for(conn, student: dict, chat_id: int | None) -> list[dict]:
    starters = [
        {
            "id": "solve",
            "label": "Solve a maths problem",
            "detail": "Work through a question, one step at a time.",
            "text": "Help me solve a mathematics problem from my grade. Show each step.",
        },
        {
            "id": "explain",
            "label": "Explain a concept",
            "detail": "A short explanation and one example.",
            "text": "Explain one idea from my current term in simple words, then give one example.",
        },
        {
            "id": "snap",
            "label": "Snap a question",
            "detail": "Paste a photo of the question.",
            "action": "image",
        },
        {
            "id": "quiz",
            "label": "Quiz me",
            "detail": "Three short questions on a topic.",
            "action": "drill",
        },
    ]
    if not chat_id:
        return starters
    rows = history(conn, student["id"], limit=40, chat_id=chat_id)
    if not rows:
        return starters
    focus = current_focus(conn, student["id"]) or {}
    concept = focus.get("concept") or ""
    if not concept:
        last_in = next((row["body"] for row in reversed(rows) if row["direction"] == "in"), "")
        concept = curriculum.best_concept(last_in, int(student["grade"]))
    home = topic_home(int(student["grade"]), concept) if concept else None
    if not home:
        return [
            {"id": "another", "label": "Another example", "text": "Show me another example of the last idea."},
            {"id": "mistake", "label": "A common mistake", "text": "What mistake should I watch for here?"},
            {"id": "quiz", "label": "Quiz me", "action": "drill"},
        ]
    asked = "\n".join(row["body"] for row in rows).lower()
    cards = []
    for item in curriculum.lesson(home["grade"], home["concept"]).get("practice") or []:
        prompt = str(item.get("prompt") or "").strip()
        if not prompt or prompt.lower() in asked:
            continue
        label = prompt if len(prompt) <= 52 else prompt[:51].rstrip() + "…"
        cards.append({"id": f"p{len(cards)}", "label": label, "text": prompt})
        if len(cards) == 3:
            break
    name = home["name"]
    if len(cards) < 3:
        cards.append({
            "id": "explain-topic",
            "label": f"Explain {name}",
            "text": f"Explain {name} in simple words, with one example.",
        })
    if len(cards) < 3:
        cards.append({
            "id": "mistake-topic",
            "label": "A common mistake",
            "text": f"What is a common mistake in {name}?",
        })
    return cards[:3]


def bundle(conn, student: dict, chat_id: int | None = None, before: int | None = None) -> dict:
    chats = list_chats(conn, student["id"])
    if chat_id is None and not before and chats:
        chat_id = chats[0]["id"]
    current = next((item for item in chats if item["id"] == chat_id), None)
    if chat_id and current is None:
        chat_id = chats[0]["id"] if chats else None
        current = chats[0] if chats else None
    messages, earlier = history_page(conn, student["id"], before=before, chat_id=chat_id) if chat_id else ([], 0)
    return {
        "phone": student.get("phone") or "",
        "name": student.get("name") or "",
        "messages": messages,
        "earlier": earlier,
        "focus": current_focus(conn, student["id"]),
        "chat": current,
        "chats": chats,
        "suggestions": suggestions_for(conn, student, chat_id),
    }


def turn(conn, student: dict, text: str, source: str, display: str | None = None, image: bytes | None = None, mime: str = "", chat_id: int | None = None) -> list[str]:
    cleaned = text.strip()
    if not cleaned:
        return []
    shown = (display or cleaned).strip()
    with bound_chat(conn, student["id"], chat_id, seed=shown, create=chat_id is None and source != "whatsapp"):
        _add(conn, student["id"], "in", shown[:2000], source)
        parts = _chunks(_respond(conn, student, cleaned, image=image, mime=mime))
        for part in parts:
            _add(conn, student["id"], "out", part, source)
        return parts


def notice(conn, student: dict, inbound: str, outbound: str, source: str = "desk") -> None:
    _add(conn, student["id"], "in", inbound[:2000], source)
    _add(conn, student["id"], "out", outbound[:2000], source)


def mark_working(conn, student: dict, typed: str, image: bytes, mime: str, chat_id: int | None = None) -> None:
    """Mark a photo of the student's own steps with the same method marks as a paper."""
    raw = grok.read_working(conn, image, mime)
    question, steps, given = _parse_working(raw, typed)
    reply = _mark_working_reply(question, steps, given)
    shown = "Mark my working" + (f"\n{typed.strip()}" if typed.strip() else "")
    with bound_chat(conn, student["id"], chat_id, seed=shown, create=chat_id is None):
        notice(conn, student, shown, reply)


def begin_drill(conn, student: dict, chat_id: int | None = None) -> None:
    """Three questions on the weak topic. Two correct answers end it."""
    with bound_chat(conn, student["id"], chat_id, seed="Three quick questions", create=chat_id is None):
        _begin_drill(conn, student)


def _begin_drill(conn, student: dict) -> None:
    state = _state(conn, student["id"])
    if state.get("mode") == "paper":
        notice(conn, student, "Three quick questions", "A paper is still open. Reply stop to leave it, then ask again.")
        return
    drill = state.get("drill") or {}
    items = drill.get("items") or []
    asked = int(drill.get("asked") or 0)
    if items and asked < len(items):
        notice(
            conn,
            student,
            "Three quick questions",
            f"Question {asked + 1} is still open.\n\n{items[asked]['prompt']}",
        )
        return
    home = _drill_topic(conn, student, state)
    known = _mastered_keys(conn, student["id"], state)
    pack = curriculum.lesson(home["grade"], home["concept"])
    chosen = []
    skipped = 0
    for item in pack.get("practice") or []:
        prompt = str(item.get("prompt") or "").strip()
        accept = [str(value) for value in (item.get("accept") or []) if str(value).strip()]
        if not prompt or not accept:
            continue
        if _prompt_key(prompt) in known:
            skipped += 1
            continue
        chosen.append({
            "prompt": prompt,
            "accept": accept,
            "answer": str(item.get("answer") or accept[0]),
        })
        if len(chosen) == 3:
            break
    if not chosen:
        if skipped:
            notice(conn, student, "Three quick questions", f"You already got the short questions on {home['name']} right.")
        else:
            notice(conn, student, "Three quick questions", f"There is no short practice set for {home['name']} yet.")
        return
    goal = min(2, len(chosen))
    state["drill"] = {
        "concept": home["concept"],
        "name": home["name"],
        "term": home.get("term"),
        "topic_id": home["id"],
        "asked": 0,
        "correct": 0,
        "goal": goal,
        "items": chosen,
    }
    state["practice"] = []
    _save_state(conn, student["id"], state)
    if len(chosen) == 1:
        intro = f"One question left on {home['name']}. You already got the others right."
    elif skipped:
        intro = f"{len(chosen)} questions on {home['name']}. Skipping the ones you already got right. Two correct, and we stop."
    else:
        intro = f"Three quick questions on {home['name']}. Two correct, and we stop."
    notice(conn, student, "Three quick questions", f"{intro}\n\n1. {chosen[0]['prompt']}")


def _prompt_key(prompt: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", str(prompt or "").lower()).strip()


def _remember_prompt(state: dict, prompt: str) -> None:
    key = _prompt_key(prompt)
    if not key:
        return
    known = [item for item in (state.get("mastered") or []) if item != key]
    known.append(key)
    state["mastered"] = known[-60:]


def _mastered_keys(conn, student_id: str, state: dict) -> set[str]:
    known = {item for item in (state.get("mastered") or []) if item}
    rows = conn.execute(
        """
        SELECT direction, body
          FROM chat_messages
         WHERE student_id = ?
         ORDER BY id DESC
         LIMIT 80
        """,
        (student_id,),
    ).fetchall()
    last_prompt = ""
    for row in reversed(rows):
        body = row["body"] or ""
        if row["direction"] != "out":
            continue
        lines = body.splitlines()
        if lines and lines[0].startswith("Correct.") and last_prompt:
            known.add(_prompt_key(last_prompt))
        for line in lines:
            match = re.match(r"^\d+\.\s+(.+)$", line.strip())
            if match:
                last_prompt = match.group(1).strip()
    return known


def _drill_topic(conn, student: dict, state: dict) -> dict:
    focus = state.get("focus") or {}
    if focus.get("concept"):
        home = topic_home(int(student["grade"]), focus["concept"])
        if home:
            return home
    report = db.progress_for(conn, student)
    if report.get("focus"):
        home = topic_home(int(student["grade"]), report["focus"][0]["concept"])
        if home:
            return home
    concept = curriculum.PLACEMENT[int(student["grade"])][4][0]
    return curriculum.describe(int(student["grade"]), concept)


def _drill_reply(conn, student: dict, state: dict, text: str) -> str | None:
    drill = state.get("drill") or {}
    items = drill.get("items") or []
    asked = int(drill.get("asked") or 0)
    if not items or asked >= len(items):
        return None
    item = items[asked]
    correct = curriculum.answers_match(_answer_body(text), item["accept"])
    drill["asked"] = asked + 1
    if correct:
        drill["correct"] = int(drill.get("correct") or 0) + 1
        _remember_prompt(state, item["prompt"])
    db.log_activity(
        conn,
        student["id"],
        "practice",
        drill.get("topic_id"),
        drill.get("name"),
        drill.get("term"),
        1 if correct else 0,
    )
    lines = ["Correct." if correct else f"Not this time. The answer is {item['answer']}."]
    done = drill["correct"] >= int(drill.get("goal") or 2) or drill["asked"] >= len(items)
    if done:
        state.pop("drill", None)
        lines.append("")
        if drill["correct"] >= int(drill.get("goal") or 2):
            word = "Two correct" if drill["correct"] >= 2 else "Correct"
            lines.append(f"{word} on {drill['name']}. That is enough for now.")
        else:
            lines.append(f"{drill['correct']} correct out of {drill['asked']} on {drill['name']}.")
    else:
        nxt = items[drill["asked"]]
        lines.extend(["", f"{drill['asked'] + 1}. {nxt['prompt']}"])
        state["drill"] = drill
    _save_state(conn, student["id"], state)
    return "\n".join(lines)


def _parse_working(raw: str, typed: str) -> tuple[str, list[str], str]:
    question = ""
    answer = ""
    steps: list[str] = []
    reading_steps = False
    for line in (raw or "").splitlines():
        stripped = line.strip()
        upper = stripped.upper()
        if upper.startswith("QUESTION:"):
            question = stripped.split(":", 1)[1].strip()
            reading_steps = False
        elif upper.startswith("ANSWER:"):
            answer = stripped.split(":", 1)[1].strip()
            reading_steps = False
        elif upper.startswith("STEPS:"):
            reading_steps = True
        elif reading_steps and stripped:
            steps.append(stripped.lstrip("-").strip())
    if question.lower() in {"none", "none."}:
        question = ""
    if answer.lower() in {"none", "none."}:
        answer = ""
    typed = typed.strip()
    if typed:
        question = typed if not question else f"{typed}\n{question}"
    return question, [step for step in steps if step], answer


def _mark_working_reply(question: str, steps: list[str], given: str) -> str:
    if not question:
        return "I could not see the question. Type it with the photo, and keep the steps in the picture."
    solved = curriculum.solve_question(question)
    if not solved or not str(solved.get("answer") or "").strip():
        return "I could not mark that working, because I could not work the question. Type the question with its numbers."
    memo = [str(step).strip() for step in (solved.get("steps") or []) if str(step).strip()]
    marked = curriculum.mark_question(
        {
            "marks": len(memo) + 1 if memo else 1,
            "memo": memo,
            "accept": solved.get("accept") or [str(solved["answer"])],
        },
        given,
        steps,
    )
    if marked["correct"]:
        head = "The answer is correct."
    else:
        head = "The final answer needs a fix."
    if marked["method_marks"]:
        head += f" Method {marked['method_awarded']}/{marked['method_marks']}."
    elif not steps:
        head += " No steps were visible, so there is no method mark."
    lines = [head]
    if not marked["correct"]:
        lines.append(f"The answer is {solved['answer']}.")
    kept = [step["text"] for step in marked["steps_marked"] if step.get("earned")]
    missed = [step["text"] for step in marked["memo_marked"] if step.get("marks") and not step.get("earned")]
    if kept:
        lines.extend(["", "Kept:", *[f"- {step}" for step in kept[:3]]])
    if missed:
        lines.extend(["", "Fix:", *[f"- {step}" for step in missed[:3]]])
    return "\n".join(lines)


def remember(conn, message_id: str) -> bool:
    """Return True when this WhatsApp message has not been handled yet."""
    if not message_id:
        return True
    seen = conn.execute(
        "SELECT message_id FROM whatsapp_seen WHERE message_id = ?",
        (message_id,),
    ).fetchone()
    if seen:
        return False
    conn.execute(
        "INSERT INTO whatsapp_seen (message_id, received_at) VALUES (?, ?)",
        (message_id, db.now()),
    )
    return True


def accept_whatsapp(conn, phone: str, text: str, message_id: str) -> list[str]:
    if not remember(conn, message_id):
        return []
    row = conn.execute("SELECT * FROM people WHERE phone = ?", (phone,)).fetchone()
    if not row or row["role"] != "student":
        return [
            "This WhatsApp number is not linked to a student account. "
            "Ask an administrator to add it."
        ]
    student = dict(row)
    if not student.get("active", 1):
        return ["This account is not active. Ask an administrator."]
    return turn(conn, student, text, "whatsapp")


def _add(conn, student_id: str, direction: str, body: str, source: str) -> None:
    chat_id = _active_chat.get()
    if not chat_id:
        chat_id = open_chat(conn, student_id, None, seed=body, create=False)
    conn.execute(
        """
        INSERT INTO chat_messages (student_id, chat_id, direction, body, source, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
        """,
        (student_id, chat_id, direction, body, source, db.now()),
    )


def _chunks(text: str, limit: int = 3500) -> list[str]:
    text = text.strip()
    if len(text) <= limit:
        return [text]
    parts = []
    current = ""
    for block in text.split("\n\n"):
        piece = block if not current else f"{current}\n\n{block}"
        if len(piece) <= limit:
            current = piece
            continue
        if current:
            parts.append(current)
        current = block[:limit]
    if current:
        parts.append(current)
    return parts or [text[:limit]]


def current_focus(conn, student_id: str) -> dict | None:
    focus = _state(conn, student_id).get("focus") or {}
    if not focus.get("concept"):
        return None
    return {"concept": focus["concept"], "name": focus.get("name") or focus["concept"], "term": focus.get("term")}


def set_focus(conn, student: dict, concept: str) -> dict | None:
    state = _state(conn, student["id"])
    if not concept:
        state.pop("focus", None)
        state["practice"] = []
        _save_state(conn, student["id"], state)
        return None
    home = topic_home(int(student["grade"]), concept)
    if not home:
        return None
    state["focus"] = {
        "concept": home["concept"],
        "name": home["name"],
        "term": home["term"],
        "grade": home["grade"],
    }
    state["practice"] = []
    _save_state(conn, student["id"], state)
    return current_focus(conn, student["id"])


def _focused_reply(conn, student: dict, state: dict, text: str) -> str | None:
    focus = state.get("focus") or {}
    if not focus.get("concept"):
        return None
    if _key(text) in {"anything", "any topic", "ask anything", "leave topic", "all topics"}:
        state.pop("focus", None)
        state["practice"] = []
        _save_state(conn, student["id"], state)
        return "Ask any mathematics question."
    home = topic_home(int(focus.get("grade") or student["grade"]), focus["concept"])
    if not home:
        return None
    return _topic_reply(conn, student, home, text)


def mark_explained(conn, student_id: str, concept: str) -> None:
    """Remember that this student finished the explanation for a topic."""
    state = _state(conn, student_id)
    known = [item for item in (state.get("explained") or []) if item != concept]
    known.append(concept)
    state["explained"] = known[-80:]
    _save_state(conn, student_id, state)


def is_explained(conn, student_id: str, concept: str) -> bool:
    return concept in (_state(conn, student_id).get("explained") or [])


def _state(conn, student_id: str) -> dict:
    row = conn.execute(
        "SELECT state_json FROM chat_state WHERE student_id = ?",
        (student_id,),
    ).fetchone()
    if not row:
        return {"mode": "idle", "practice": []}
    try:
        data = json.loads(row["state_json"])
    except json.JSONDecodeError:
        data = {}
    data.setdefault("mode", "idle")
    data.setdefault("practice", [])
    return data


def _save_state(conn, student_id: str, state: dict) -> None:
    conn.execute(
        """
        INSERT INTO chat_state (student_id, state_json, updated_at)
        VALUES (?, ?, ?)
        ON CONFLICT(student_id) DO UPDATE SET
            state_json = excluded.state_json,
            updated_at = excluded.updated_at
        """,
        (student_id, json.dumps(state), db.now()),
    )


def _key(text: str) -> str:
    cleaned = re.sub(r"[^a-z0-9 ]", " ", text.lower())
    return re.sub(r"\s+", " ", cleaned).strip()


def _respond(conn, student: dict, text: str, image: bytes | None = None, mime: str = "") -> str:
    state = _state(conn, student["id"])
    key = _key(text)
    paper_term = _paper_request(key)
    if key in {"help", "menu", "commands"}:
        extra = ""
        if state.get("mode") == "paper":
            extra = "\n\nA paper is in progress. Reply with the answer, next, previous, hint, or stop."
        return _help(student) + extra
    if key in {"progress", "report"}:
        extra = ""
        if state.get("mode") == "paper":
            extra = "\n\nA paper is still in progress."
        return _progress(conn, student) + extra
    if key == "stop":
        if state.get("drill"):
            state.pop("drill", None)
            _save_state(conn, student["id"], state)
            return "The three questions are stopped. Ask a mathematics question when you are ready."
        if state.get("mode") != "paper":
            return "There is no paper in progress. Send a mathematics question, or reply paper."
        state["mode"] = "idle"
        state.pop("paper", None)
        _save_state(conn, student["id"], state)
        return "The paper is saved. No score was submitted. Reply paper to continue."
    if key in {"paper again", "exam again"} or (paper_term and key.endswith("again")):
        return _start_paper(conn, student, state, paper_term or CURRENT_TERM, fresh=True)
    if paper_term and state.get("mode") == "paper" and state.get("paper", {}).get("term") == paper_term:
        return "This question is still open.\n\n" + _paper_question(state["paper"])
    if paper_term:
        saved = db.load_draft(conn, student["id"], f"g{student['grade']}-t{paper_term}")
        if saved and "again" not in key:
            return _start_paper(conn, student, state, paper_term)
        existing = _latest_paper(conn, student["id"], student["grade"], paper_term)
        if existing and "again" not in key:
            return (
                f"The Term {paper_term} paper is already marked {existing['score']}/{existing['total']}.\n"
                f"Reply paper again to write it once more."
            )
        return _start_paper(conn, student, state, paper_term)
    if state.get("mode") == "paper":
        command = _paper_command(conn, student, state, text)
        if command is not None:
            return command
        if _looks_like_answer(text):
            return _paper_answer(conn, student, state, text)
        if _is_conversation(text):
            return (
                _conversation(conn, student, text, "A term paper is still open.")
                + "\n\nThe paper is still open.\n\n"
                + _paper_question(state["paper"])
            )
        return "This paper is still open. Reply with the answer, or stop to leave it.\n\n" + _paper_question(state["paper"])
    drilled = _drill_reply(conn, student, state, text)
    if drilled is not None:
        return drilled
    focused = _focused_reply(conn, student, state, text)
    if focused is not None:
        return focused
    if image and state.get("mode") != "paper":
        return _question(conn, student, state, text, image=image, mime=mime)
    if state.get("practice") and _looks_like_answer(text):
        return _practice_answer(conn, student, state, text)
    if _is_conversation(text):
        note = ""
        if state.get("practice"):
            note = "Practice questions are still open. After the reply, one sentence can invite an answer such as 1 15."
        return _conversation(conn, student, text, note)
    state["practice"] = []
    state["mode"] = "idle"
    _save_state(conn, student["id"], state)
    return _question(conn, student, state, text, image=image, mime=mime)


def _help(student: dict) -> str:
    first = student["name"].split()[0]
    return (
        f"{first}, send a mathematics question. I will give the answer and the steps.\n\n"
        "You can also say:\n"
        "progress — this week's work\n"
        "paper — the Term 4 paper, one question at a time\n"
        "paper 2 — a paper for another term\n"
        "hint, next, previous, work — during a paper\n"
        "stop — leave a paper without a score\n"
        "help — show this again\n\n"
        "When practice questions are open, reply 15, or 1 15 if two are open."
    )


def _progress(conn, student: dict) -> str:
    report = db.progress_for(conn, student)
    week = report["week"]
    lines = [
        f"This week: {week['questions']} question{'s' if week['questions'] != 1 else ''}, "
        f"{week['correct']} of {week['practised']} marked answers correct."
    ]
    written = [item for item in report["exams"] if item["score"] is not None]
    if written:
        latest = written[-1]
        lines.append(f"Latest paper: Term {latest['term']} · {latest['score']}/{latest['total']}.")
    else:
        lines.append("No term paper has been submitted yet.")
    if report["focus"]:
        lines.append("")
        lines.append("Focus")
        for item in report["focus"]:
            lines.append(f"{item['name']}: {item['reason']}")
    return "\n".join(lines)


def _paper_request(key: str) -> int | None:
    if key in {"paper", "exam", "test", "examination"}:
        return CURRENT_TERM
    match = re.fullmatch(r"(?:term|paper|exam|test)\s*([1-4])(?:\s+again)?", key)
    if match:
        return int(match.group(1))
    return None


def _latest_paper(conn, student_id: str, grade: int, term: int) -> dict | None:
    row = conn.execute(
        """
        SELECT score, total FROM exam_results
         WHERE student_id = ? AND paper_id = ?
         ORDER BY id DESC LIMIT 1
        """,
        (student_id, f"g{grade}-t{term}"),
    ).fetchone()
    return dict(row) if row else None


def _start_paper(conn, student: dict, state: dict, term: int, fresh: bool = False) -> str:
    questions = []
    for item in curriculum.paper_questions(student["grade"], term):
        questions.append({
            "id": item["id"],
            "prompt": item["prompt"],
            "accept": item["accept"],
            "memo": item["memo"],
            "marks": item["marks"],
            "topic_id": item["topic_id"],
            "topic": item["topic"],
            "hint": curriculum.exam_hint(item),
        })
    paper_id = f"g{student['grade']}-t{term}"
    draft = None if fresh else db.load_draft(conn, student["id"], paper_id)
    if fresh:
        db.delete_draft(conn, student["id"], paper_id)
    paper = {
        "term": term,
        "index": int(draft["index"]) if draft else 0,
        "answers": draft["answers"] if draft else {},
        "working": draft["working"] if draft else {},
        "questions": questions,
    }
    if paper["index"] >= len(questions):
        paper["index"] = 0
    state["mode"] = "paper"
    state["practice"] = []
    state["paper"] = paper
    _save_paper(conn, student, state)
    opening = "Continuing the saved paper." if draft else "Reply with the final answer. Reply work and one step. Each reply adds the next line."
    return (
        f"Term {term} paper\n"
        f"{len(questions)} questions · 50 marks\n"
        f"{opening}\n"
        "Reply hint, next, previous, or stop.\n\n"
        + _paper_question(paper)
    )


def _paper_question(paper: dict) -> str:
    question = paper["questions"][paper["index"]]
    number = paper["index"] + 1
    total = len(paper["questions"])
    return (
        f"Question {number} of {total} · {question['marks']} marks\n"
        f"{question['prompt']}"
    )


def _paper_command(conn, student: dict, state: dict, text: str) -> str | None:
    paper = state["paper"]
    _ensure_maps(paper)
    key = _key(text)
    if key == "hint":
        question = paper["questions"][paper["index"]]
        return f"Hint: {question.get('hint') or 'Show the method, then the final answer.'}\n\n" + _paper_question(paper)
    if key in {"previous", "back"}:
        paper["index"] = max(0, paper["index"] - 1)
        _save_paper(conn, student, state)
        return _paper_question(paper)
    if key == "next":
        if paper["index"] >= len(paper["questions"]) - 1:
            return _finish_paper(conn, student, state)
        paper["index"] += 1
        _save_paper(conn, student, state)
        return _paper_question(paper)
    if key == "submit":
        return _finish_paper(conn, student, state)
    if re.match(r"^(work|working)\b", text.strip(), re.I):
        body = re.sub(r"^(work|working)\s*:?\s*", "", text.strip(), count=1, flags=re.I)
        if not body:
            return "Reply work and one step, for example: work 15/100 of 240."
        question = paper["questions"][paper["index"]]
        qid = str(question["id"])
        steps = db.working_steps(paper["working"].get(qid))
        steps.append(body.strip()[:500])
        paper["working"][qid] = steps[:24]
        _save_paper(conn, student, state)
        return f"Step {len(paper['working'][qid])} saved.\n\n" + _paper_question(paper)
    return None


def _ensure_maps(paper: dict) -> None:
    raw = paper.get("answers")
    if isinstance(raw, list):
        mapped = {}
        for index, item in enumerate(raw, start=1):
            mapped[str(item.get("id") or index)] = item.get("given", "")
        paper["answers"] = mapped
    paper.setdefault("answers", {})
    paper.setdefault("working", {})


def _save_paper(conn, student: dict, state: dict) -> None:
    paper = state["paper"]
    _ensure_maps(paper)
    db.save_draft(
        conn,
        student["id"],
        f"g{student['grade']}-t{paper['term']}",
        paper["index"],
        paper["answers"],
        paper["working"],
    )
    _save_state(conn, student["id"], state)


def _paper_answer(conn, student: dict, state: dict, text: str) -> str:
    paper = state["paper"]
    _ensure_maps(paper)
    question = paper["questions"][paper["index"]]
    paper["answers"][str(question["id"])] = _answer_body(text)
    _save_paper(conn, student, state)
    return "Answer saved. Reply next for the following question, or previous to go back.\n\n" + _paper_question(paper)


def _finish_paper(conn, student: dict, state: dict) -> str:
    paper = state["paper"]
    _ensure_maps(paper)
    term = paper["term"]
    detail = []
    score = 0
    lines = []
    for index, question in enumerate(paper["questions"], start=1):
        qid = str(question.get("id") or index)
        given = str(paper["answers"].get(qid, "") or "")
        steps = db.working_steps(paper["working"].get(qid))
        marked = curriculum.mark_question(question, given, steps)
        score += marked["awarded"]
        detail.append({
            "id": qid,
            "prompt": question["prompt"],
            "topic": question["topic"],
            "given": given,
            "working": steps,
            "answer": question["accept"][0],
            "memo": question["memo"],
            "marks": question["marks"],
            **marked,
        })
        if marked["correct"]:
            lines.append(f"{index}. {marked['awarded']}/{question['marks']} · answer correct")
        elif marked["method_marks"]:
            lines.append(
                f"{index}. {marked['awarded']}/{question['marks']} · "
                f"method {marked['method_awarded']}/{marked['method_marks']}"
            )
        else:
            lines.append(f"{index}. {marked['awarded']}/{question['marks']}")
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
        (
            student["id"],
            f"g{student['grade']}-t{term}",
            student["grade"],
            term,
            score,
            50,
            json.dumps(detail),
            db.now(),
        ),
    )
    db.delete_draft(conn, student["id"], f"g{student['grade']}-t{term}")
    state["mode"] = "idle"
    state.pop("paper", None)
    _save_state(conn, student["id"], state)
    return f"Term {term} paper\n{score}/50\n\n" + "\n".join(lines)


def _looks_like_answer(text: str) -> bool:
    """A practice or paper reply carries a value, such as 15 or 1 15."""
    if curriculum.solve_question(text):
        return False
    if re.search(r"\d\s*[\+\-\*/x×÷]\s*\d", text):
        return False
    if re.search(r"\b(add|plus|sum|subtract|minus|multiply|times|divide|calculate|find|simplify|solve|what|how|which|write|evaluate|determine|explain)\b", text, re.I):
        return False
    if _practice_choice(text):
        return True
    if "?" in text or len(text) > 40:
        return False
    return bool(re.search(r"\d", text))


def _conversation(conn, student: dict, text: str, note: str = "") -> str:
    recent = history(conn, student["id"], limit=20)
    if recent and recent[-1]["direction"] == "in" and recent[-1]["body"].strip() == text.strip():
        recent = recent[:-1]
    return grok.reply(conn, student, text, [_brief(item) for item in recent], note)


def _brief(item: dict) -> dict:
    """Keep the conversation, and shorten a long worked example to its answer."""
    body = item["body"].strip()
    if item["direction"] == "out" and len(body) > 420:
        first = body.splitlines()[0][:160]
        found = re.search(r"Answer:\s*([^\n]+)", body)
        body = f"{first}\nAnswer: {found.group(1).strip()[:80]}" if found else first
    data = dict(item)
    data["body"] = body[:600]
    return data


def _is_conversation(text: str) -> bool:
    if curriculum.solve_question(text):
        return False
    if re.search(r"\d\s*[\+\-\*/x×÷=]\s*\d", text):
        return False
    if re.search(
        r"\b(thanks|thank you|how are you|who are you|can you talk|hello there|what do you mean|never mind)\b",
        text,
        re.I,
    ):
        return True
    if re.search(r"\d", text):
        return False
    if any(score >= 4 for score in curriculum.phrase_score(text).values()):
        return False
    if re.search(
        r"\b(find|calculate|simplify|solve|hcf|lcm|factor|equation|fraction|percent|percentage|pythagoras|integer|exponent|decimal|ratio|area|volume|probability|graph)\b",
        text,
        re.I,
    ):
        return False
    return len(text.split()) <= 40


def _practice_choice(text: str) -> tuple[int, str] | None:
    match = re.fullmatch(r"([12])\s*[:.)-]?\s+(.+)", text.strip(), re.S)
    if not match:
        return None
    return int(match.group(1)), _answer_body(match.group(2))


def _answer_body(text: str) -> str:
    body = text.strip()
    body = re.sub(r"^(the\s+)?answer\s*(is|=|:)\s*", "", body, flags=re.I)
    return body.strip()


def _practice_answer(conn, student: dict, state: dict, text: str) -> str:
    rows = []
    for item_id in state.get("practice") or []:
        row = conn.execute(
            "SELECT * FROM practice_items WHERE id = ? AND student_id = ?",
            (item_id, student["id"]),
        ).fetchone()
        if row and not row["answered"]:
            rows.append(dict(row))
    if not rows:
        state["practice"] = []
        _save_state(conn, student["id"], state)
        return _question(conn, student, state, text)
    choice = _practice_choice(text)
    if choice:
        number, given = choice
        if number > len(rows):
            return f"There is no question {number}. Reply 1 and the answer."
        return _mark_practice(conn, student, state, rows, rows[number - 1], given)
    given = _answer_body(text)
    matched = [row for row in rows if curriculum.answers_match(given, json.loads(row["accept_json"]))]
    if len(rows) > 1 and len(matched) != 1:
        lines = ["Reply with the question number and the answer, for example 1 15.", ""]
        for index, row in enumerate(rows, start=1):
            lines.append(f"{index}. {row['prompt']}")
        return "\n".join(lines)
    target = matched[0] if matched else rows[0]
    return _mark_practice(conn, student, state, rows, target, given)


def _mark_practice(conn, student, state, rows, row, given: str) -> str:
    expected = json.loads(row["accept_json"])
    correct = curriculum.answers_match(given, expected)
    if not row["answered"]:
        conn.execute("UPDATE practice_items SET answered = 1 WHERE id = ?", (row["id"],))
        db.log_activity(
            conn,
            student["id"],
            "practice",
            row["topic_id"],
            row["topic_name"],
            row["term"],
            1 if correct else 0,
        )
    remaining = [item["id"] for item in rows if item["id"] != row["id"]]
    state["practice"] = remaining
    _save_state(conn, student["id"], state)
    head = "Correct." if correct else "Not this time."
    lines = [head, f"The answer is {row['answer_text']}."]
    if remaining:
        pending = next(item for item in rows if item["id"] in remaining)
        number = rows.index(pending) + 1
        lines.append("")
        lines.append(f"Question {number} is still open.")
        lines.append(pending["prompt"])
    else:
        lines.append("")
        lines.append("Send another mathematics question when you are ready.")
    return "\n".join(lines)


def _follow_up(asked: str, practice: list[dict]) -> dict | None:
    key = re.sub(r"[^a-z0-9]+", " ", asked.lower()).strip()
    for item in practice:
        prompt = re.sub(r"[^a-z0-9]+", " ", str(item.get("prompt") or "").lower()).strip()
        if prompt and prompt != key:
            return item
    return None


def _question(conn, student: dict, state: dict, text: str, image: bytes | None = None, mime: str = "") -> str:
    memo = _saved_memo(conn, student, text)
    direct = None if memo else curriculum.solve_question(text)
    if direct and direct.get("concept") in curriculum.NAMES:
        judged = curriculum.classify(text, student["grade"], direct["concept"])
    else:
        judged = curriculum.classify(text, student["grade"])
        direct = None
    if direct and not direct.get("prompt"):
        direct = {**direct, "prompt": text.strip()}
    topic = _topic(student["grade"], judged["concept"])
    pack = curriculum.lesson(student["grade"], judged["concept"])
    db.save_question(conn, student["id"], text[:2000], topic["id"], topic["name"], topic.get("term"), None)
    db.log_activity(conn, student["id"], "question", topic["id"], topic["name"], topic.get("term"), None)
    follow = _follow_up(text, pack["practice"])
    saved = db.save_practice(conn, student["id"], topic, [follow] if follow else [])
    state["mode"] = "idle"
    state["practice"] = [item["id"] for item in saved]
    _save_state(conn, student["id"], state)
    passage = _passage(text, student["grade"], judged["concept"], question_words=bool(direct))
    if memo:
        body = _memo_reply(memo)
    elif image:
        known = str(direct.get("answer") or "") if direct else ""
        excerpt = passage["excerpt"] if passage else ""
        body = _trim_reply(grok.answer_image(conn, student, image, mime, text, excerpt, known))
        if known and known not in body:
            body = _short_answer(direct)
        if not body:
            body = _from_passage(conn, student, text, passage) or _method_hint(topic, pack)
    elif direct:
        body = _with_known(conn, student, text, direct, passage) or _short_answer(direct)
    else:
        body = _from_passage(conn, student, text, passage) or _method_hint(topic, pack)
    line = _page_line(passage)
    if line and line not in body:
        body += f"\n\n{line}"
    if saved:
        body += f"\n\nTry this: {saved[0]['prompt']}"
    return body


def week_gaps(conn) -> list[dict]:
    """Questions from the last 7 days with no saved answer, no calculation, and no page."""
    from datetime import datetime, timedelta

    start = (datetime.now() - timedelta(days=7)).strftime("%Y-%m-%d %H:%M:%S")
    rows = conn.execute(
        """
        SELECT q.body, q.created_at, p.grade
          FROM questions q
          JOIN people p ON p.id = q.student_id
         WHERE q.created_at >= ? AND p.role = 'student'
         ORDER BY q.created_at DESC
        """,
        (start,),
    ).fetchall()
    seen: dict[tuple, dict | None] = {}
    for row in rows:
        text = str(row["body"] or "").strip()
        if len(text) < 8:
            continue
        grade = row["grade"]
        key = (grade, _memo_key(text))
        if key in seen:
            if seen[key]:
                seen[key]["count"] += 1
            continue
        if _saved_memo(conn, {"id": "", "grade": grade}, text):
            seen[key] = None
            continue
        if curriculum.solve_question(text):
            seen[key] = None
            continue
        judged = curriculum.classify(text, grade)
        if _passage(text, grade, judged["concept"], question_words=False):
            seen[key] = None
            continue
        seen[key] = {
            "prompt": text[:500],
            "grade": grade,
            "count": 1,
            "asked_at": row["created_at"],
        }
    gaps = [item for item in seen.values() if item]
    return gaps[:25]


def _saved_memo(conn, student: dict, text: str) -> dict | None:
    rows = conn.execute(
        """
        SELECT id, grade, prompt, answer, steps
          FROM memos
         WHERE grade IS NULL OR grade = ?
         ORDER BY id DESC
        """,
        (student["grade"],),
    ).fetchall()
    best = None
    best_score = 0
    for row in rows:
        score = _memo_score(text, row["prompt"])
        if score > best_score:
            best_score = score
            best = row
    if best_score < 0.72:
        return None
    return dict(best)


def _memo_key(text: str) -> str:
    cleaned = text.lower().replace("−", "-").replace("×", "x").replace("÷", "/")
    cleaned = re.sub(r"[^a-z0-9]+", " ", cleaned)
    return re.sub(r"\s+", " ", cleaned).strip()


def _memo_tokens(key: str) -> set[str]:
    skip = {
        "the", "a", "an", "of", "and", "from", "to", "in", "on", "for", "with",
        "identify", "find", "what", "is", "are", "this", "that", "these", "those",
        "number", "numbers", "please", "pls",
    }
    return {token for token in key.split() if len(token) > 1 and token not in skip}


def _memo_numbers(text: str) -> list[str]:
    return re.findall(r"\d+", text)


_MEMO_PROPS = {
    "prime", "primes", "even", "odd", "composite", "divisible", "multiple", "multiples",
    "hcf", "lcm", "percent", "percentage", "square", "squares", "factor", "factors",
}


def _same_memo_numbers(asked: str, prompt: str) -> bool:
    left = _memo_numbers(asked)
    right = _memo_numbers(prompt)
    if len(left) < 4 or len(right) < 4:
        return True
    if left == right or set(left) == set(right):
        return True
    extra = {"1", "2", "3", "4", "5", "6"}
    left_set, right_set = set(left), set(right)
    if len(left_set - right_set) == 1 and not (right_set - left_set):
        only = next(iter(left_set - right_set))
        return only in extra and left.count(only) == 1
    if len(right_set - left_set) == 1 and not (left_set - right_set):
        only = next(iter(right_set - left_set))
        return only in extra and right.count(only) == 1
    return False


def _memo_score(asked: str, prompt: str) -> float:
    asked_key = _memo_key(asked)
    prompt_key = _memo_key(prompt)
    if not asked_key or not prompt_key:
        return 0
    if not _same_memo_numbers(asked, prompt):
        return 0
    if asked_key == prompt_key:
        return 2
    asked_tokens = _memo_tokens(asked_key)
    prompt_tokens = _memo_tokens(prompt_key)
    if (asked_tokens & _MEMO_PROPS) != (prompt_tokens & _MEMO_PROPS):
        return 0
    if len(asked_key) >= 24 and len(prompt_key) >= 24 and (asked_key in prompt_key or prompt_key in asked_key):
        return 1.2
    if len(asked_tokens) < 3 or len(prompt_tokens) < 3:
        return 0
    shared = asked_tokens & prompt_tokens
    if len(shared) < 3:
        return 0
    cover = len(shared) / min(len(asked_tokens), len(prompt_tokens))
    return cover if cover >= 0.6 else 0


def _memo_reply(memo: dict) -> str:
    lines = [f"The answer is {memo['answer'].strip()}."]
    steps = [line.strip() for line in str(memo.get("steps") or "").splitlines() if line.strip()]
    lines.extend(steps[:3])
    lines.append("This answer is saved for this question.")
    return "\n".join(lines)


def _passage(question: str, grade: int, concept: str, question_words: bool = False) -> dict | None:
    """One clean curriculum sentence for this grade, or nothing when the match is weak."""
    if _index is None or not _index.passages:
        return None
    question_anchors, concept_anchors = _anchors(question, concept)
    if question_words and not question_anchors:
        return None
    required = question_anchors or concept_anchors
    if not required:
        return None
    hits = _index.search(question, grade, curriculum.keywords_for(concept), limit=8)
    for hit in hits:
        excerpt = hit.get("excerpt") or ""
        if _policy_heading(excerpt):
            continue
        sentences = _clean_sentences(excerpt, required)
        if not sentences:
            continue
        return {
            "page": hit["page"],
            "sentence": sentences[0],
            "excerpt": " ".join(sentences[:2])[:400],
        }
    return None


def _anchors(question: str, concept: str) -> tuple[set[str], set[str]]:
    concept_text = " ".join(
        [curriculum.NAMES.get(concept, ""), concept.replace("_", " "), *curriculum.keywords_for(concept)]
    )
    return _content_words(question), _content_words(concept_text)


def _content_words(text: str) -> set[str]:
    lowered = text.lower().replace("%", " percent ")
    return {
        token
        for token in re.findall(r"[a-z0-9]+", lowered)
        if len(token) > 3 and token not in _GENERIC
    }


def _policy_heading(text: str) -> bool:
    lower = text.lower()
    return "clarification" in lower or "assessment policy" in lower or "content area" in lower


def _has_anchor(text: str, anchors: set[str]) -> bool:
    for word in re.findall(r"[a-z0-9]+", text.lower()):
        for anchor in anchors:
            if word == anchor or (len(anchor) >= 5 and word.startswith(anchor)):
                return True
    return False


def _clean_sentences(excerpt: str, anchors: set[str]) -> list[str]:
    text = indexer.strip_branding(excerpt)
    parts = [part.strip() for part in re.split(r"(?<=[.!?])\s+", text) if part.strip()]
    if not parts and text:
        parts = [text]
    found = []
    for part in parts:
        sentence = re.sub(r"\s+", " ", part).strip()
        sentence = re.sub(r"^[•*\-–—]+\s*", "", sentence).strip()
        sentence = re.sub(r"\blearners have to\b", "", sentence, flags=re.I)
        sentence = re.sub(r"\blearners should\b", "", sentence, flags=re.I)
        sentence = re.sub(r"\s+", " ", sentence).strip(" ,;")
        if "…" in sentence or "..." in sentence or len(sentence) > 180:
            continue
        if not sentence or not sentence[0].isupper() or not indexer.readable(sentence):
            continue
        if _messy(sentence) or not _has_anchor(sentence, anchors):
            continue
        if sentence[-1] not in ".!?":
            sentence += "."
        found.append(sentence)
        if len(found) == 2:
            break
    return found


def _messy(sentence: str) -> bool:
    if re.search(r"[•]|(\d+\.){2,}", sentence):
        return True
    if sentence.count("=") > 1:
        return True
    if re.search(
        r"\b(copyright|isbn|contents|published|all rights|learners|learner|teachers|teacher|clarification|guidelines|duration)\b",
        sentence,
        re.I,
    ):
        return True
    letters = re.findall(r"[A-Za-z]", sentence)
    capitals = sum(1 for letter in letters if letter.isupper())
    return bool(letters) and capitals / len(letters) > 0.3


def _page_line(passage: dict | None) -> str:
    if not passage:
        return ""
    return f"Page {passage['page']}. {passage['sentence']}"


def _with_known(conn, student: dict, text: str, direct: dict, passage: dict | None, focus: str = "") -> str:
    """Gemini explains a calculated answer. Empty when it changes the result."""
    if not grok.configured(conn):
        return ""
    answer = str(direct.get("answer") or "")
    if not answer:
        return ""
    steps = "\n".join(_step_lines(direct.get("steps")))
    note = (
        f"The correct result is {answer}. "
        "Explain it in at most four short lines and keep that result. "
        "Do not add a practice question. "
        "Do not mention a book, a publisher, or a company."
    )
    if steps:
        note += f"\nUse these steps:\n{steps}"
    if passage:
        note += f"\nCurriculum passage:\n{passage['excerpt']}"
    recent = history(conn, student["id"], limit=12)
    if recent and recent[-1]["direction"] == "in" and recent[-1]["body"].strip() == text.strip():
        recent = recent[:-1]
    spoken = grok.reply(conn, student, text, [_brief(item) for item in recent], note, focus=focus)
    if _model_missed(spoken):
        return ""
    body = _trim_reply(spoken)
    if answer not in body:
        return ""
    return body


def _from_passage(conn, student: dict, text: str, passage: dict | None) -> str:
    """Gemini answers a question that has no saved memorandum and no calculation."""
    if not grok.configured(conn):
        return ""
    note = (
        "This question has no saved memorandum. "
        "Answer it in at most four short lines. "
        "Put the result on the first line when you can give one. "
        "Do not add a practice question. "
        "Do not mention a book, a publisher, a company, or a page number."
    )
    if passage:
        note += (
            "\nUse this curriculum passage when it helps. "
            f"Do not copy more than one short sentence from it.\n{passage['excerpt']}"
        )
    recent = history(conn, student["id"], limit=12)
    if recent and recent[-1]["direction"] == "in" and recent[-1]["body"].strip() == text.strip():
        recent = recent[:-1]
    answer = grok.reply(conn, student, text, [_brief(item) for item in recent], note)
    if _model_missed(answer):
        return ""
    return _trim_reply(answer)


def _model_missed(text: str) -> bool:
    head = text.strip().lower()
    return (
        head.startswith("i can chat once")
        or head.startswith("the conversation service did not answer")
        or head.startswith("i could not form a reply")
    )


def _trim_reply(text: str) -> str:
    cleaned = indexer.strip_branding(text)
    lines = []
    for line in cleaned.splitlines():
        piece = line.strip()
        if not piece:
            if lines and lines[-1] != "":
                lines.append("")
            continue
        if re.match(r"^page\s+\d+\b", piece, re.I):
            continue
        lines.append(piece)
        if len([item for item in lines if item]) >= 4:
            break
    body = "\n".join(lines).strip()
    if len(body) > 500:
        body = body[:499].rsplit(" ", 1)[0].rstrip(",;:") + "."
    return body


def _topic(grade: int, concept: str) -> dict:
    if curriculum.term_of(grade, concept):
        return curriculum.describe(grade, concept)
    home = curriculum.first_home(concept)
    if not home:
        return curriculum.describe(grade, concept)
    return curriculum.describe(home[0], concept)


def _step_lines(value) -> list[str]:
    if isinstance(value, str):
        value = [value]
    lines = []
    for step in value or []:
        text = str(step).strip()
        if text:
            lines.append(text)
        if len(lines) == 3:
            break
    return lines


def _short_answer(item: dict) -> str:
    answer = str(item.get("answer") or "").strip()
    if "\n" in answer:
        lines = ["The answers are:", *answer.splitlines()]
    else:
        lines = [f"The answer is {answer}."]
    lines.extend(_step_lines(item.get("steps")))
    return "\n".join(lines)


def _method_hint(topic: dict, pack: dict) -> str:
    """The topic method, without a different question's worked example."""
    where = topic["name"]
    if topic.get("grade"):
        where += f", Grade {topic['grade']}"
    if topic.get("term"):
        where += f" Term {topic['term']}"
    lines = [where, ""]
    lines.extend(_step_lines(pack.get("steps")))
    lines.extend(["", "Send the question with its numbers, and I will work that question."])
    return "\n".join(lines)


def _short_lesson(topic: dict, pack: dict) -> str:
    where = topic["name"]
    if topic.get("grade"):
        where += f", Grade {topic['grade']}"
    if topic.get("term"):
        where += f" Term {topic['term']}"
    lines = [where, ""]
    lines.extend(_step_lines(pack.get("steps")))
    example = pack.get("example") or {}
    prompt = str(example.get("prompt") or "").strip()
    answer = example.get("answer")
    if prompt and answer:
        lines.extend(["", prompt, f"The answer is {answer}."])
    return "\n".join(lines)


def topic_home(grade: int, concept: str) -> dict | None:
    if grade not in (7, 8, 9) or concept not in curriculum.NAMES:
        return None
    if curriculum.term_of(grade, concept) is None:
        return None
    return curriculum.describe(grade, concept)


def topic_messages(conn, person_id: str, grade: int, concept: str) -> list[dict]:
    rows = conn.execute(
        """
        SELECT id, direction, body, created_at
          FROM topic_chats
         WHERE person_id = ? AND grade = ? AND concept = ?
         ORDER BY id DESC
         LIMIT 40
        """,
        (person_id, grade, concept),
    ).fetchall()
    return [dict(row) for row in reversed(rows)]


def topic_turn(conn, person: dict, grade: int, concept: str, text: str) -> list[dict]:
    home = topic_home(grade, concept)
    if not home:
        return []
    cleaned = text.strip()
    if not cleaned:
        return topic_messages(conn, person["id"], grade, concept)
    conn.execute(
        """
        INSERT INTO topic_chats (person_id, grade, concept, direction, body, created_at)
        VALUES (?, ?, ?, 'in', ?, ?)
        """,
        (person["id"], grade, concept, cleaned[:2000], db.now()),
    )
    reply = _topic_reply(conn, person, home, cleaned)
    conn.execute(
        """
        INSERT INTO topic_chats (person_id, grade, concept, direction, body, created_at)
        VALUES (?, ?, ?, 'out', ?, ?)
        """,
        (person["id"], grade, concept, reply[:4000], db.now()),
    )
    return topic_messages(conn, person["id"], grade, concept)


def _topic_reply(conn, person: dict, home: dict, text: str) -> str:
    name = home["name"]
    focus = f"This chat is only for {name}."
    direct = curriculum.solve_question(text)
    scores = curriculum.phrase_score(text)
    mine = scores.get(home["concept"], 0)
    other = max((score for key, score in scores.items() if key != home["concept"]), default=0)
    if direct and direct.get("concept") not in (None, home["concept"]):
        return focus
    if other >= 4 and other > mine:
        return focus
    if _is_conversation(text) and mine < 4 and not direct:
        return f"Ask a {name} question. {focus}"
    on_topic = mine >= 4 or bool(direct and direct.get("concept") == home["concept"])
    if on_topic:
        memo = _saved_memo(conn, {"grade": home["grade"]}, text)
        if memo:
            return _memo_reply(memo)
    passage = _topic_passage(text, home["grade"], home["concept"])
    if direct and direct.get("concept") == home["concept"]:
        body = _with_known(conn, {**person, "grade": home["grade"]}, text, direct, passage, focus=name) or _short_answer(direct)
    else:
        body = _topic_explain(conn, person, home, text, passage) or _method_hint(home, curriculum.lesson(home["grade"], home["concept"]))
    line = _page_line(passage)
    question_words = _content_words(text)
    if line and question_words and passage and not _has_anchor(passage["sentence"], question_words):
        line = ""
    if line and line not in body and focus not in body:
        body += f"\n\n{line}"
    return body


def _topic_passage(question: str, grade: int, concept: str) -> dict | None:
    if _index is None or not _index.passages:
        return None
    phrases = [phrase for phrase, weight in curriculum.PHRASES.get(concept, []) if weight >= 5]
    if not phrases:
        return None
    hits = _index.search(question, grade, curriculum.keywords_for(concept), limit=6, require_phrases=phrases)
    if not hits:
        hits = _index.search(curriculum.NAMES[concept], grade, phrases, limit=3, require_phrases=phrases)
    anchors = _content_words(" ".join([curriculum.NAMES.get(concept, ""), *phrases, question]))
    for hit in hits:
        excerpt = hit.get("excerpt") or ""
        if _policy_heading(excerpt):
            continue
        sentences = _clean_sentences(excerpt, anchors)
        if not sentences:
            continue
        return {
            "page": hit["page"],
            "sentence": sentences[0],
            "excerpt": " ".join(sentences[:2])[:400],
        }
    return None


def _topic_explain(conn, person: dict, home: dict, text: str, passage: dict | None) -> str:
    if not grok.configured(conn):
        return ""
    name = home["name"]
    note = "Do not add a practice question. Do not mention a book, a publisher, or a company."
    if passage:
        note += f"\nUse this curriculum passage when it helps:\n{passage['excerpt']}"
    recent = [
        {"direction": item["direction"], "body": item["body"]}
        for item in topic_messages(conn, person["id"], home["grade"], home["concept"])
    ]
    if recent and recent[-1]["direction"] == "in" and recent[-1]["body"].strip() == text.strip():
        recent = recent[:-1]
    spoken = grok.reply(conn, {**person, "grade": home["grade"]}, text, recent[-12:], note, focus=name)
    if _model_missed(spoken):
        return ""
    body = _trim_reply(spoken)
    if body.lower().startswith("this chat is only for") and name.lower() not in body.lower():
        return f"This chat is only for {name}."
    return body
