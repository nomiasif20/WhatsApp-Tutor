import { useEffect, useRef, useState } from "react";
import { api, percent, when } from "../api";
import Calculator from "../Calculator.jsx";
import TopicGuide from "../TopicGuide.jsx";

export default function Student({ section = "ask", launch = null, onLaunched, onFix, name = "" }) {
  const [progress, setProgress] = useState(null);
  const refresh = () => api("/api/progress").then(setProgress).catch(() => {});
  useEffect(() => { refresh(); }, []);
  useEffect(() => {
    if (launch?.paperId || launch?.concept) onLaunched?.();
  }, [launch, onLaunched]);

  return (
    <>
      {(section === "ask" || section === "chat") && (
        <WhatsApp onPractised={refresh} focusConcept={launch?.concept || ""} prefill={launch?.prefill || ""} onPrefillUsed={onLaunched} studentName={name} />
      )}
      {(section === "learn" || section === "syllabus") && (
        <Syllabus progress={progress} onPractised={refresh} startConcept={launch?.concept || ""} />
      )}
      {section === "exams" && <Exams onDone={refresh} startId={launch?.paperId || ""} onFix={onFix} />}
      {section === "progress" && <Progress progress={progress} />}
    </>
  );
}

function Ask({ onPractised }) {
  const [text, setText] = useState("");
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState(null);

  async function submit(event, concept) {
    event?.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      let data;
      if (file && !concept) {
        const body = new FormData();
        body.set("question", text);
        body.set("file", file);
        data = await api("/api/ask", { method: "POST", body });
      } else {
        data = await api("/api/ask", { method: "POST", json: { question: text, concept: concept || "" } });
      }
      setResult(data);
      onPractised();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack">
      <div>
        <p className="kicker">Term 4 is underway</p>
        <h1>Ask a question</h1>
        <p className="lede">This is your exam practice. Write the question and press Enter. You get the answer, the method, and similar questions. The short chat lives under WhatsApp.</p>
      </div>
      <form className="composer" onSubmit={(event) => submit(event)}>
        <label className="sr" htmlFor="question">Question</label>
        <textarea
          id="question"
          value={text}
          placeholder="Write the question, then press Enter. A photo or PDF can be attached as well."
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              if (text.trim() || file) submit(event);
            }
          }}
        />
        <div className="row">
          <label className="file quiet">
            <span>{file ? file.name : "Attach a photo or PDF"}</span>
            <input type="file" accept=".pdf,image/png,image/jpeg,image/webp" onChange={(event) => setFile(event.target.files?.[0] || null)} />
          </label>
          <button className="primary" type="submit" disabled={busy || (!text.trim() && !file)}>
            {busy ? "Reading the syllabus…" : "Send"}
          </button>
        </div>
        {error ? <p className="bad">{error}</p> : null}
      </form>
      {result ? <Lesson data={result} onConcept={(concept) => submit(null, concept)} onPractised={onPractised} /> : null}
    </div>
  );
}

function WhatsApp({ onPractised, focusConcept = "", prefill = "", onPrefillUsed, studentName = "" }) {
  const [messages, setMessages] = useState(null);
  const [chats, setChats] = useState([]);
  const [activeId, setActiveId] = useState(null);
  const [suggestions, setSuggestions] = useState([]);
  const [finder, setFinder] = useState("");
  const [who, setWho] = useState(studentName);
  const [focus, setFocus] = useState(null);
  const [phone, setPhone] = useState("");
  const [text, setText] = useState("");
  const [image, setImage] = useState(null);
  const [attach, setAttach] = useState(null);
  const [imageOpen, setImageOpen] = useState(false);
  const [marking, setMarking] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [pendingDelete, setPendingDelete] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [recording, setRecording] = useState(false);
  const [earlier, setEarlier] = useState(0);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const scroller = useRef(null);
  const openedEarlier = useRef(false);
  const generation = useRef(0);
  const recorder = useRef(null);
  const chunks = useRef([]);
  const photoPick = useRef(null);
  const docPick = useRef(null);

  useEffect(() => { setWho(studentName); }, [studentName]);

  useEffect(() => {
    const ticket = ++generation.current;
    let stop = false;
    setMessages(null);
    openedEarlier.current = false;
    function pull() {
      const path = activeId ? `/api/chat?chat_id=${activeId}` : "/api/chat";
      api(path)
        .then((data) => {
          if (stop || generation.current !== ticket) return;
          applyChat(data, activeId);
        })
        .catch((err) => {
          if (!stop && generation.current === ticket) setError(err.message);
        });
    }
    function applyChat(data, requested) {
      setChats(data.chats || []);
      setSuggestions(data.suggestions || []);
      if (data.name) setWho(data.name);
      setPhone(data.phone || "");
      setFocus(data.focus || null);
      setError("");
      if (!requested && data.chat?.id) {
        setActiveId(data.chat.id);
        return;
      }
      if (requested && data.chat?.id && data.chat.id !== requested) {
        setActiveId(data.chat.id);
        return;
      }
      setMessages((current) => mergeMessages(current, data.messages));
      if (!openedEarlier.current) setEarlier(data.earlier || 0);
    }
    pull();
    const timer = setInterval(pull, 4000);
    return () => {
      stop = true;
      clearInterval(timer);
    };
  }, [activeId]);

  useEffect(() => {
    if (!focusConcept) return;
    api("/api/chat/focus", { method: "POST", json: { concept: focusConcept } })
      .then((data) => setFocus(data.focus || null))
      .catch(() => {});
  }, [focusConcept]);

  const seenPrefill = useRef("");
  if (prefill && prefill !== seenPrefill.current) {
    seenPrefill.current = prefill;
    setText(prefill);
  }

  useEffect(() => {
    if (prefill) onPrefillUsed?.();
  }, [prefill, onPrefillUsed]);

  const lastId = messages?.[messages.length - 1]?.id;
  const stickToLatest = useRef(true);
  useEffect(() => {
    const pane = scroller.current;
    if (pane && stickToLatest.current) pane.scrollTop = pane.scrollHeight;
  }, [lastId]);

  function rememberScroll() {
    const pane = scroller.current;
    if (!pane) return;
    stickToLatest.current = pane.scrollHeight - pane.scrollTop - pane.clientHeight < 80;
  }

  async function loadEarlier() {
    if (!messages?.length || loadingEarlier) return;
    const pane = scroller.current;
    const beforeHeight = pane ? pane.scrollHeight : 0;
    setLoadingEarlier(true);
    openedEarlier.current = true;
    try {
      const data = await api(`/api/chat?chat_id=${activeId}&before=${messages[0].id}`);
      setMessages((current) => mergeMessages(data.messages, current));
      setEarlier(data.earlier || 0);
      requestAnimationFrame(() => {
        if (pane) pane.scrollTop = pane.scrollHeight - beforeHeight;
      });
    } catch (err) {
      setError(err.message);
    } finally {
      setLoadingEarlier(false);
    }
  }

  function takeImage(file) {
    takeFile(file, "image");
  }

  function takeFile(file, kind) {
    if (!file) return;
    const type = String(file.type || "");
    const name = String(file.name || "").toLowerCase();
    const photo = kind === "image" || type.startsWith("image/");
    const pdf = kind === "document" || type === "application/pdf" || name.endsWith(".pdf");
    if (!photo && !pdf) {
      setError("Attach a photo or a PDF.");
      return;
    }
    if (photo && file.size > 8 * 1024 * 1024) {
      setError("That image is larger than 8 MB.");
      return;
    }
    if (pdf && file.size > 20 * 1024 * 1024) {
      setError("That document is larger than 20 MB.");
      return;
    }
    setError("");
    setImage((current) => {
      if (current?.url) URL.revokeObjectURL(current.url);
      return photo ? { file, url: URL.createObjectURL(file) } : null;
    });
    setAttach({ kind: photo ? "image" : "document", file, name: file.name || (photo ? "photo.jpg" : "question.pdf") });
    setImageOpen(true);
    setToolsOpen(false);
  }

  function clearImage() {
    setImage((current) => {
      if (current?.url) URL.revokeObjectURL(current.url);
      return null;
    });
    setAttach(null);
  }

  function onPaste(event) {
    const items = [...(event.clipboardData?.items || [])];
    const picture = items.find((item) => item.type.startsWith("image/"));
    const pasted = event.clipboardData?.getData("text") || "";
    if (!picture) return;
    event.preventDefault();
    const file = picture.getAsFile();
    if (file) takeImage(file);
    if (pasted.trim()) setText((current) => (current ? `${current}\n${pasted}` : pasted));
  }

  async function startDrill() {
    if (busy) return;
    setBusy(true);
    setError("");
    stickToLatest.current = true;
    try {
      const data = await api("/api/chat/drill", { method: "POST", json: { chat_id: activeId } });
      setMessages((current) => mergeMessages(current, data.messages));
      setChats(data.chats || []);
      setSuggestions(data.suggestions || []);
      if (data.chat?.id) setActiveId(data.chat.id);
      setEarlier(data.earlier || 0);
      onPractised();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function removeChat(item) {
    setError("");
    try {
      const data = await api(`/api/chats/${item.id}`, { method: "DELETE" });
      setChats(data.chats || []);
      setSuggestions(data.suggestions || []);
      setPendingDelete(null);
      if (item.id === activeId) {
        setMessages(data.chat ? null : []);
        setActiveId(data.chat?.id ?? null);
      }
    } catch (err) {
      setError(err.message);
    }
  }

  async function startChat() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const data = await api("/api/chats", { method: "POST", json: {} });
      setChats(data.chats || []);
      setSuggestions(data.suggestions || []);
      setMessages([]);
      setText("");
      setImageOpen(false);
      setMarking(false);
      clearImage();
      if (data.chat?.id) setActiveId(data.chat.id);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  function askSuggestion(item) {
    if (item.action === "image") {
      setMarking(false);
      setImageOpen(true);
      return;
    }
    if (item.action === "drill") {
      startDrill();
      return;
    }
    if (item.text) send(null, item.text);
  }

  async function send(event, override) {
    event?.preventDefault();
    const body = (override ?? text).trim();
    const packed = attach || (image ? { kind: "image", file: image.file, name: image.file.name } : null);
    if ((!body && !packed) || busy) return;
    setBusy(true);
    setError("");
    setText("");
    stickToLatest.current = true;
    try {
      let data;
      if (marking && packed?.kind !== "image") {
        setError("Paste a photo of the working.");
        setText(body);
        setBusy(false);
        return;
      }
      if (packed && override === undefined) {
        const form = new FormData();
        form.append("text", body);
        form.append("purpose", marking ? "mark" : "search");
        if (activeId) form.append("chat_id", String(activeId));
        form.append("file", packed.file, packed.name || packed.file.name || "question");
        data = await api("/api/chat", { method: "POST", body: form });
        clearImage();
        setImageOpen(false);
      } else {
        data = await api("/api/chat", { method: "POST", json: { text: body, chat_id: activeId } });
      }
      setMessages((current) => mergeMessages(current, data.messages));
      setChats(data.chats || []);
      setSuggestions(data.suggestions || []);
      if (data.chat?.id && data.chat.id !== activeId) setActiveId(data.chat.id);
      setEarlier(data.earlier || 0);
      if ("focus" in data) setFocus(data.focus || null);
      if (marking) {
        setMarking(false);
        setImageOpen(false);
      }
      onPractised();
    } catch (err) {
      setError(err.message);
      setText(body);
    } finally {
      setBusy(false);
    }
  }

  async function sendVoice(blob, transcript) {
    if (busy) return;
    setBusy(true);
    setError("");
    stickToLatest.current = true;
    try {
      const form = new FormData();
      form.append("text", transcript || "");
      if (activeId) form.append("chat_id", String(activeId));
      if (blob) form.append("file", blob, "voice.webm");
      const data = await api("/api/chat", { method: "POST", body: form });
      setMessages((current) => mergeMessages(current, data.messages));
      setChats(data.chats || []);
      setSuggestions(data.suggestions || []);
      if (data.chat?.id && data.chat.id !== activeId) setActiveId(data.chat.id);
      setEarlier(data.earlier || 0);
      onPractised();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
      setRecording(false);
    }
  }

  async function toggleVoice() {
    if (busy) return;
    if (recording) {
      recorder.current?.stop?.();
      recorder.current?.stopRecording?.();
      return;
    }
    const Speech = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (Speech) {
      const rec = new Speech();
      rec.lang = "en-ZA";
      rec.interimResults = false;
      rec.onresult = (event) => {
        const said = event.results?.[0]?.[0]?.transcript || "";
        if (said.trim()) sendVoice(null, said.trim());
        else setRecording(false);
      };
      rec.onerror = () => {
        setRecording(false);
        setError("The voice note could not be heard. Try again, or type the question.");
      };
      rec.onend = () => setRecording(false);
      recorder.current = rec;
      rec.start();
      setRecording(true);
      setError("");
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setError("This browser cannot record a voice note. Type the question instead.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const media = new MediaRecorder(stream);
      chunks.current = [];
      media.ondataavailable = (event) => { if (event.data.size) chunks.current.push(event.data); };
      media.onstop = () => {
        stream.getTracks().forEach((track) => track.stop());
        const blob = new Blob(chunks.current, { type: media.mimeType || "audio/webm" });
        sendVoice(blob, "");
      };
      recorder.current = media;
      media.start();
      setRecording(true);
      setError("");
    } catch {
      setError("The microphone is not available. Type the question instead.");
    }
  }

  const visibleChats = chats.filter((item) => item.title.toLowerCase().includes(finder.trim().toLowerCase()));
  const groups = groupChats(visibleChats);
  const lastTitle = chats.find((item) => item.id === activeId)?.title || "Tutor";
  const canSend = Boolean(text.trim() || attach || image);

  return (
    <div className="ask-shell wa-shell">
      <aside className="chat-side wa-side">
        <div className="wa-side-head">
          <strong>Chats</strong>
          <button className="new-chat" type="button" onClick={startChat} disabled={busy}>New chat</button>
        </div>
        <input
          className="chat-find"
          value={finder}
          placeholder="Search"
          aria-label="Search chats"
          onChange={(event) => setFinder(event.target.value)}
        />
        <div className="chat-list">
          {!chats.length ? (
            <p className="chat-empty">No conversations yet. The last chat opens here after you ask.</p>
          ) : null}
          {chats.length && !groups.length ? <p className="chat-empty">No chats match that search.</p> : null}
          {groups.map((group) => (
            <section key={group.label}>
              <h2>{group.label}</h2>
              {group.items.map((item) => (
                <div key={item.id} className={item.id === activeId ? "chat-row on" : "chat-row"}>
                  <span className="avatar" aria-hidden="true">👩‍🏫</span>
                  <button className="chat-open" type="button" onClick={() => { setPendingDelete(null); setActiveId(item.id); }}>
                    <strong>{item.title}</strong>
                    <small>{chatWhen(item.updated_at)}</small>
                  </button>
                  <button
                    className="chat-delete"
                    type="button"
                    aria-label={pendingDelete === item.id ? `Confirm delete ${item.title}` : `Delete ${item.title}`}
                    onClick={() => (pendingDelete === item.id ? removeChat(item) : setPendingDelete(item.id))}
                  >
                    {pendingDelete === item.id ? "Delete" : "×"}
                  </button>
                </div>
              ))}
            </section>
          ))}
        </div>
      </aside>
    <div className="chat-desk wa-desk">
      <div className="chat-head wa-head">
        <span className="avatar" aria-hidden="true">👩‍🏫</span>
        <div>
          <h1>Tutor</h1>
          <p>{busy ? "typing…" : "online"} · {lastTitle}</p>
        </div>
      </div>
      {focus?.name ? (
        <div className="focus-bar">
          <span>Answering {focus.name} only.</span>
          <button
            className="quiet"
            type="button"
            onClick={() => api("/api/chat/focus", { method: "POST", json: { concept: "" } }).then((data) => setFocus(data.focus || null))}
          >
            Ask anything
          </button>
        </div>
      ) : null}
      <div className="thread wa-thread" ref={scroller} onScroll={rememberScroll}>
        {earlier > 0 ? (
          <button className="quiet earlier" type="button" onClick={loadEarlier} disabled={loadingEarlier}>
            {loadingEarlier ? "Loading…" : "Earlier messages"}
          </button>
        ) : null}
        {messages && messages.length === 0 ? (
          <div className="msg theirs">
            <span className="avatar" aria-hidden="true">👩‍🏫</span>
            <div className="bubble theirs">
              <span>{greeting(who)}. I am your mathematics tutor. Send a question, a photo, a PDF, or a voice note.</span>
              <small>now</small>
            </div>
          </div>
        ) : null}
        {dayGroups(messages).map((item) => {
          if (item.kind === "day") {
            return <div key={item.key} className="day-chip">{item.label}</div>;
          }
          const message = item.message;
          const mine = message.direction === "in";
          return (
            <div key={message.id} className={mine ? "msg mine" : "msg theirs"}>
              <div className={mine ? "bubble mine" : "bubble theirs"}>
                <span>{message.body}</span>
                <small>{message.source === "whatsapp" ? "WhatsApp · " : ""}{chatTime(message.created_at)}</small>
              </div>
            </div>
          );
        })}
        {!messages ? <p className="meta">Loading the last chat…</p> : null}
      </div>
      {suggestions.length ? (
        <div className="suggest-row">
          {suggestions.map((item) => (
            <button key={item.id} type="button" className="suggest" onClick={() => askSuggestion(item)} disabled={busy}>
              {item.label}
            </button>
          ))}
        </div>
      ) : null}
      {imageOpen || attach ? (
        <div className="image-search" tabIndex={0} onPaste={onPaste}>
          <p>{attach?.kind === "document" ? `Document ready: ${attach.name}` : marking ? "Photo of your steps is ready." : "Photo ready. You can type the question with it."}</p>
          {image ? <img src={image.url} alt="Attached question" /> : null}
          <div className="row">
            {attach ? <button className="quiet" type="button" onClick={clearImage}>Remove</button> : null}
          </div>
        </div>
      ) : null}
      {toolsOpen ? (
        <div className="ask-tools wa-attach">
          <button className="quiet" type="button" onClick={() => photoPick.current?.click()}>Photo</button>
          <button className="quiet" type="button" onClick={() => docPick.current?.click()}>Document</button>
          <button className={marking ? "quiet on" : "quiet"} type="button" onClick={() => { setMarking(true); photoPick.current?.click(); }}>Mark working</button>
          <button className="quiet" type="button" disabled={busy} onClick={startDrill}>Three questions</button>
        </div>
      ) : null}
      <form className="chat-compose ask-bar wa-bar" onSubmit={send}>
        <button className="plus" type="button" aria-label="Attach" aria-expanded={toolsOpen} onClick={() => setToolsOpen((open) => !open)}>+</button>
        <input ref={photoPick} className="sr" type="file" accept="image/png,image/jpeg,image/webp,image/gif" onChange={(event) => { const file = event.target.files?.[0]; if (file) takeFile(file, "image"); event.target.value = ""; }} />
        <input ref={docPick} className="sr" type="file" accept="application/pdf,.pdf" onChange={(event) => { const file = event.target.files?.[0]; if (file) takeFile(file, "document"); event.target.value = ""; }} />
        <textarea
          rows={1}
          value={text}
          placeholder={recording ? "Listening…" : "Message"}
          onChange={(event) => setText(event.target.value)}
          onPaste={onPaste}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              event.currentTarget.form?.requestSubmit();
            }
          }}
        />
        {canSend ? (
          <button className="send-round" aria-label={busy ? "Sending" : "Send"} disabled={busy}>{busy ? "…" : "➤"}</button>
        ) : (
          <button className={recording ? "send-round mic on" : "send-round mic"} type="button" aria-label={recording ? "Stop voice note" : "Voice note"} onClick={toggleVoice} disabled={busy}>
            {recording ? "■" : "🎤"}
          </button>
        )}
      </form>
      {error ? <p className="bad">{error}</p> : null}
    </div>
    </div>
  );
}

const STARTERS = [
  { id: "solve", label: "Solve a maths problem", detail: "Work through a question, one step at a time.", text: "Help me solve a mathematics problem from my grade. Show each step." },
  { id: "explain", label: "Explain a concept", detail: "A short explanation and one example.", text: "Explain one idea from my current term in simple words, then give one example." },
  { id: "snap", label: "Snap a question", detail: "Paste a photo of the question.", action: "image" },
  { id: "quiz", label: "Quiz me", detail: "Three short questions on a topic.", action: "drill" },
];

function StarterIcon({ id }) {
  const kind = id === "explain" || id === "explain-topic" ? "explain"
    : id === "snap" ? "snap"
    : id === "quiz" ? "quiz"
    : "solve";
  return (
    <span className={`ask-ico ${kind}`} aria-hidden="true">
      {kind === "explain" ? "💡" : kind === "snap" ? "📷" : kind === "quiz" ? "☰" : "✎"}
    </span>
  );
}

function greeting(name) {
  const hour = new Date().getHours();
  const part = hour < 12 ? "morning" : hour < 17 ? "afternoon" : "evening";
  const first = String(name || "").trim().split(" ")[0];
  return first ? `Good ${part}, ${first}` : `Good ${part}`;
}

function groupChats(chats) {
  const order = ["Today", "Yesterday", "This week", "Earlier"];
  const buckets = new Map(order.map((label) => [label, []]));
  for (const item of chats) {
    buckets.get(chatBucket(item.updated_at)).push(item);
  }
  return order.filter((label) => buckets.get(label).length).map((label) => ({ label, items: buckets.get(label) }));
}

function chatBucket(value) {
  const date = chatDate(value);
  if (!date) return "Earlier";
  const today = new Date();
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const that = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const diff = Math.round((start - that) / 86400000);
  if (diff <= 0) return "Today";
  if (diff === 1) return "Yesterday";
  if (diff < 7) return "This week";
  return "Earlier";
}

function chatWhen(value) {
  const date = chatDate(value);
  if (!date) return "";
  const bucket = chatBucket(value);
  if (bucket === "Today") {
    const mins = Math.max(1, Math.round((Date.now() - date.getTime()) / 60000));
    if (mins < 60) return `${mins}m ago`;
    const hours = Math.round(mins / 60);
    if (hours < 12) return `${hours}h ago`;
    return chatTime(value);
  }
  if (bucket === "Yesterday") return "Yesterday";
  return date.toLocaleDateString("en-ZA", { day: "numeric", month: "short" });
}

function mergeMessages(current, incoming) {
  const byId = new Map((current || []).map((message) => [message.id, message]));
  for (const message of incoming || []) byId.set(message.id, message);
  return [...byId.values()].sort((a, b) => a.id - b.id);
}

function chatDate(value) {
  if (!value) return null;
  const date = new Date(String(value).replace(" ", "T"));
  return Number.isNaN(date.getTime()) ? null : date;
}

function dayKey(date) {
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

function dayLabel(date) {
  const today = new Date();
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const that = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const diff = Math.round((start - that) / 86400000);
  if (diff === 0) return "Today";
  if (diff === 1) return "Yesterday";
  const withYear = date.getFullYear() !== today.getFullYear();
  return date.toLocaleDateString("en-ZA", { day: "numeric", month: "short", year: withYear ? "numeric" : undefined });
}

function dayGroups(messages) {
  const items = [];
  let previous = "";
  for (const message of messages || []) {
    const date = chatDate(message.created_at);
    const key = date ? dayKey(date) : "undated";
    if (key !== previous) {
      items.push({ kind: "day", key: `day-${key}`, label: date ? dayLabel(date) : "Earlier" });
      previous = key;
    }
    items.push({ kind: "message", message });
  }
  return items;
}

function chatTime(value) {
  const date = chatDate(value);
  if (!date) return "";
  return date.toLocaleTimeString("en-ZA", { hour: "2-digit", minute: "2-digit" });
}

function Lesson({ data, onConcept, onPractised, brief = false }) {
  const topic = data.topic;
  return (
    <article className="sheet stack">
      <div>
        <p className="kicker">
          {data.confidence ? `${data.confidence} confidence · ` : ""}
          Grade {topic.grade} · Term {topic.term} · {topic.content_area}
        </p>
        <h2>{topic.name}</h2>
        <p className="reason">{data.reason || topic.note}</p>
        {data.read_from_file ? <p>Text was read from the attached file and used to place the topic.</p> : null}
        {data.attachment && /\.(png|jpe?g|webp)$/i.test(data.attachment) ? <img className="shot" src={data.attachment} alt="Attached work" /> : null}
        {data.alternatives?.length ? (
          <div className="chips">
            {data.alternatives.map((item) => (
              <button key={item.id} type="button" onClick={() => onConcept?.(item.concept)}>
                Use {item.name} instead
              </button>
            ))}
          </div>
        ) : null}
      </div>
      {data.direct ? <Worked title="Your question" item={data.direct} reveal /> : <Method steps={data.steps} />}
      <Worked title="Example" item={data.example} reveal />
      <section>
        <h3>Similar questions</h3>
        {data.similar?.map((item) => <PracticeItem key={item.id} item={item} onDone={onPractised} />)}
      </section>
      {brief ? null : (
        <section>
          <h3>Watch for</h3>
          <ul>{data.mistakes?.map((item) => <li key={item}>{item}</li>)}</ul>
        </section>
      )}
      {brief ? null : <Sources sources={data.sources} />}
    </article>
  );
}

function Method({ steps }) {
  if (!steps?.length) return null;
  return (
    <section>
      <h3>Method</h3>
      <ol className="steps">{steps.map((step) => <li key={step}>{step}</li>)}</ol>
    </section>
  );
}

function Worked({ title, item, reveal = false }) {
  const [open, setOpen] = useState(reveal);
  if (!item) return null;
  return (
    <section>
      <h3>{title}</h3>
      {item.prompt ? <p className="prompt">{item.prompt}</p> : null}
      <ol className="steps">{item.steps.map((step) => <li key={step}>{step}</li>)}</ol>
      {open ? <p className="final"><span>Answer</span> {item.answer}</p> : (
        <button className="quiet" type="button" onClick={() => setOpen(true)}>Show the answer</button>
      )}
    </section>
  );
}

function PracticeItem({ item, onDone, index = 1, total = 1 }) {
  const [value, setValue] = useState("");
  const [lines, setLines] = useState(["", ""]);
  const [stepFocus, setStepFocus] = useState(0);
  const [hint, setHint] = useState(false);
  const [shown, setShown] = useState(0);
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  function writeStep(sentence) {
    const next = lines.slice();
    let target = stepFocus;
    if (target < 0 || target >= next.length) target = 0;
    if (String(next[target] || "").trim()) {
      const empty = next.findIndex((line) => !String(line).trim());
      if (empty >= 0) target = empty;
      else {
        next.push(sentence);
        setLines(next);
        setStepFocus(next.length - 1);
        return;
      }
    }
    next[target] = sentence;
    setLines(next);
    setStepFocus(target);
  }

  function putNumber(number) {
    const next = lines.slice();
    const target = Math.min(Math.max(stepFocus, 0), next.length - 1);
    const current = String(next[target] || "").trim();
    next[target] = current ? `${current} ${number}` : number;
    setLines(next);
  }

  async function check(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const data = await api(`/api/practice/${item.id}/answer`, { method: "POST", json: { answer: value } });
      setResult(data);
      setShown(0);
      onDone?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="paper-desk question-desk">
      <form className="practice interactive-q" onSubmit={check}>
        <p className="kicker">Question {index} of {total}</p>
        <p className="prompt">{item.prompt}</p>
        <button className="quiet" type="button" onClick={() => setHint((open) => !open)}>
          {hint ? "Hide hint" : "Hint"}
        </button>
        {hint ? <p className="hint-box">Write one step on each line, then the final answer. Use the Casio fx-82ZA Plus for the calculation.</p> : null}
        <p className="meta">Method · one step on each line</p>
        <ol className="step-lines">
          {lines.map((line, lineIndex) => (
            <li key={`${item.id}-${lineIndex}`} className={stepFocus === lineIndex ? "on" : ""}>
              <input
                aria-label={`Step ${lineIndex + 1}`}
                value={line}
                disabled={!!result}
                placeholder={`Step ${lineIndex + 1}`}
                onFocus={() => setStepFocus(lineIndex)}
                onChange={(event) => {
                  const next = lines.slice();
                  next[lineIndex] = event.target.value;
                  setLines(next);
                }}
              />
            </li>
          ))}
        </ol>
        {result ? null : <button className="quiet" type="button" onClick={() => setLines([...lines, ""])}>Add a step</button>}
        <div className="answer-row">
          <input aria-label="Your answer" value={value} disabled={!!result} placeholder="Final answer" onChange={(event) => setValue(event.target.value)} />
          {result ? null : <button className="primary" disabled={busy || !value.trim()}>Check</button>}
        </div>
        {error ? <p className="bad">{error}</p> : null}
        {result ? (
          <div className={result.correct ? "verdict good" : "verdict bad"}>
            <strong>{result.correct ? "Correct." : "Not yet."}</strong>
            <span> Answer: {result.answer}</span>
            {shown > 0 ? (
              <ol>{result.steps.slice(0, shown).map((step) => <li key={step}>{step}</li>)}</ol>
            ) : null}
            {shown < (result.steps?.length || 0) ? (
              <button className="quiet" type="button" onClick={() => setShown(shown + 1)}>
                {shown === 0 ? "Show the first step" : "Next step"}
              </button>
            ) : null}
          </div>
        ) : null}
      </form>
      {result ? null : <Calculator key={item.id} stepNumber={Math.min(stepFocus, lines.length - 1) + 1} onWrite={writeStep} onNumber={putNumber} />}
    </div>
  );
}

function Sources({ sources }) {
  return (
    <section>
      <h3>From the trained curriculum</h3>
      {!sources?.length ? <p>No close passage was found in the trained documents for this wording.</p> : null}
      {sources?.map((source) => (
        <blockquote key={`${source.page}-${source.excerpt.slice(0, 24)}`}>
          <p>{source.excerpt}</p>
          <footer>{source.page ? `Page ${source.page}` : "Curriculum"}</footer>
        </blockquote>
      ))}
    </section>
  );
}

function TopicStudy({ data, onPractised, startStage = "explain", startHeading = "" }) {
  const topic = data.topic;
  const steps = data.steps || [];
  const [stage, setStage] = useState(startStage);
  const [ready, setReady] = useState(Boolean(data.explained));
  const [questions, setQuestions] = useState([]);
  const [quizIndex, setQuizIndex] = useState(0);
  const [quizError, setQuizError] = useState("");
  const [messages, setMessages] = useState(null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [chatError, setChatError] = useState("");

  useEffect(() => {
    setStage(startStage);
    setReady(Boolean(data.explained));
    setQuestions([]);
    setQuizIndex(0);
    setQuizError("");
    setMessages(null);
    setDraft("");
  }, [topic.id, data.explained]);

  useEffect(() => {
    setStage(startStage);
  }, [startStage, topic.id]);

  useEffect(() => {
    if (stage !== "teacher") return undefined;
    let cancel = false;
    api(`/api/lesson/teacher?concept=${topic.concept}`)
      .then((payload) => { if (!cancel) setMessages(payload.messages || []); })
      .catch((err) => { if (!cancel) setChatError(err.message); });
    return () => { cancel = true; };
  }, [stage, topic.concept]);

  async function openQuiz(nextStage = "quiz") {
    setQuizError("");
    setBusy(true);
    try {
      if (!ready) {
        await api("/api/lesson/ready", { method: "POST", json: { concept: topic.concept } });
        setReady(true);
      }
      const payload = await api("/api/lesson/quiz", { method: "POST", json: { concept: topic.concept } });
      setQuestions(payload.questions || []);
      setQuizIndex(0);
      setStage(nextStage);
    } catch (err) {
      setQuizError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function askTeacher(event) {
    event.preventDefault();
    const text = draft.trim();
    if (!text || busy) return;
    setBusy(true);
    setChatError("");
    setDraft("");
    try {
      const payload = await api("/api/lesson/teacher", { method: "POST", json: { concept: topic.concept, text } });
      setMessages(payload.messages || []);
    } catch (err) {
      setChatError(err.message);
      setDraft(text);
    } finally {
      setBusy(false);
    }
  }

  return (
    <article className="sheet stack topic-study">
      <div>
        <p className="kicker">Grade {topic.grade} · Term {topic.term}</p>
        <h2>{topic.name}</h2>
        <p>{topic.note}</p>
      </div>
      <div className="path-tabs" role="tablist" aria-label="Lesson">
        <button className={stage === "explain" ? "primary" : "quiet"} type="button" onClick={() => setStage("explain")}>1. Lesson</button>
        <button className={stage === "teacher" ? "primary" : "quiet"} type="button" onClick={() => setStage("teacher")}>2. AI teacher</button>
        <button className={stage === "quiz" ? "primary" : "quiet"} type="button" disabled={busy} onClick={() => (questions.length ? setStage("quiz") : openQuiz("quiz"))}>3. Quiz</button>
        <button className={stage === "question" ? "primary" : "quiet"} type="button" disabled={busy} onClick={() => (questions.length ? setStage("question") : openQuiz("question"))}>4. Question</button>
      </div>
      {stage === "explain" ? (
        <section>
          <p className="meta">Open each idea to see its example. The quiz button below opens the questions for this topic.</p>
          <TopicGuide key={`${topic.id}-${startHeading}`} topic={topic} steps={steps} guides={data.guides} mistakes={data.mistakes} example={data.example} startHeading={startHeading} />
          {quizError ? <p className="bad">{quizError}</p> : null}
          <button className="primary" type="button" disabled={busy} onClick={() => openQuiz("quiz")}>
            {busy ? "Opening the quiz…" : "I've read this. Open the quiz"}
          </button>
        </section>
      ) : null}
      {stage === "teacher" ? (
        <section className="teacher-chat">
          <p className="meta">This teacher only answers {topic.name}. Ask how a step works.</p>
          <div className="teacher-log">
            {messages?.length ? messages.map((message) => (
              <p key={message.id} className={message.direction === "in" ? "mine" : "theirs"}>{message.body}</p>
            )) : <p>Ask a question about {topic.name}.</p>}
          </div>
          <form className="try-row" onSubmit={askTeacher}>
            <label className="sr" htmlFor="teacher-ask">Question</label>
            <input id="teacher-ask" value={draft} placeholder={`Ask about ${topic.name}`} onChange={(event) => setDraft(event.target.value)} />
            <button className="primary" type="submit" disabled={busy || !draft.trim()}>{busy ? "Sending…" : "Ask"}</button>
          </form>
          {chatError ? <p className="bad">{chatError}</p> : null}
        </section>
      ) : null}
      {stage === "quiz" || stage === "question" ? (
        <section>
          <h3>{stage === "question" ? "Question" : "Quiz"}</h3>
          <p className="meta">These questions stay on {topic.name}. Write the steps, use the Casio fx-82ZA Plus, then check. Two correct is enough to move on.</p>
          {!questions.length ? <p>Read each idea, then open the quiz or a question.</p> : null}
          {questions[quizIndex] ? (
            <>
              <PracticeItem key={questions[quizIndex].id} item={questions[quizIndex]} index={quizIndex + 1} total={questions.length} onDone={onPractised} />
              <div className="paper-nav">
                <button className="quiet" type="button" disabled={quizIndex === 0} onClick={() => setQuizIndex(quizIndex - 1)}>Previous</button>
                <button className="primary" type="button" disabled={quizIndex >= questions.length - 1} onClick={() => setQuizIndex(quizIndex + 1)}>Next question</button>
              </div>
            </>
          ) : null}
        </section>
      ) : null}
    </article>
  );
}

function Syllabus({ progress, onPractised, startConcept = "" }) {
  const [terms, setTerms] = useState([]);
  const [current, setCurrent] = useState(4);
  const [lesson, setLesson] = useState(null);
  const [pane, setPane] = useState("explain");
  const [heading, setHeading] = useState("");
  const [openTerm, setOpenTerm] = useState(4);
  const [busy, setBusy] = useState(false);
  const pending = useRef(startConcept);

  useEffect(() => {
    if (startConcept) pending.current = startConcept;
  }, [startConcept]);

  useEffect(() => {
    let cancel = false;
    api("/api/syllabus").then((data) => {
      if (cancel) return;
      setTerms(data.terms);
      setCurrent(data.current_term);
      setOpenTerm(data.current_term);
    });
    return () => { cancel = true; };
  }, []);

  useEffect(() => {
    const concept = pending.current;
    if (!concept || !terms.length) return;
    const topic = terms.flatMap((item) => item.topics).find((item) => item.concept === concept);
    if (!topic) return;
    pending.current = "";
    setPane("explain");
    setHeading("");
    setOpenTerm(topic.term);
    setBusy(true);
    api(`/api/lesson?concept=${topic.concept}`)
      .then((data) => setLesson(data))
      .finally(() => setBusy(false));
  }, [terms, startConcept]);

  async function openTopic(topic, stage = "explain", nextHeading = "") {
    setPane(stage);
    setHeading(nextHeading);
    setOpenTerm(topic.term);
    if (lesson?.topic?.concept === topic.concept) return;
    setBusy(true);
    try {
      const data = await api(`/api/lesson?concept=${topic.concept}`);
      setLesson(data);
    } finally {
      setBusy(false);
    }
  }

  const mastery = new Map((progress?.terms || []).flatMap((term) => term.topics.map((topic) => [topic.id, topic])));
  const grade = progress?.student?.grade;

  return (
    <div className="syllabus">
      <div className="syllabus-head">
        <p className="kicker">{grade ? `Grade ${grade}` : "Your grade"}</p>
        <h1>Learn</h1>
        <p className="lede">Each term holds its topics. Under a topic are the headings. Open a heading for the lesson, then the quiz.</p>
      </div>
      <div className="topic-desk">
        <div className="coverage term-tree">
          {!terms.length ? <p>Loading the topics…</p> : null}
          {terms.map((term) => (
            <section className="term-block" key={term.term}>
              <button className={openTerm === term.term ? "term-head on" : "term-head"} type="button" onClick={() => setOpenTerm(term.term)}>
                Term {term.term}{term.term === current ? " · now" : ""}
              </button>
              {openTerm === term.term ? term.topics.map((topic) => {
                const stats = mastery.get(topic.id);
                const open = lesson?.topic?.id === topic.id;
                const mark = stats?.ready ? "Ready" : stats?.attempted ? percent(stats.accuracy) : "";
                return (
                  <article className={open ? "topic-block on" : "topic-block"} key={topic.id}>
                    <div className="cov">
                      <button className="cov-name" type="button" onClick={() => openTopic(topic, "explain")}>
                        {topic.name}
                      </button>
                      <span className="cov-mark">{mark}</span>
                      <button
                        className={open && pane === "teacher" ? "topic-chat on" : "topic-chat"}
                        type="button"
                        aria-label={`Ask the AI teacher about ${topic.name}`}
                        title={`${topic.name} teacher`}
                        onClick={() => openTopic(topic, "teacher")}
                      >
                        <ChatIcon />
                      </button>
                    </div>
                    <ul className="subheads">
                      {(topic.headings || []).map((item) => (
                        <li key={item}>
                          <button
                            className={open && heading === item ? "on" : ""}
                            type="button"
                            onClick={() => openTopic(topic, "explain", item)}
                          >
                            {item}
                          </button>
                        </li>
                      ))}
                    </ul>
                  </article>
                );
              }) : null}
            </section>
          ))}
        </div>
        {lesson ? (
          <div className="lesson-pane">
            {busy ? <p className="lede">Opening the topic…</p> : null}
            <TopicStudy key={`${lesson.topic.id}-${heading}`} data={lesson} startStage={pane} startHeading={heading} onPractised={onPractised} />
          </div>
        ) : (
          <aside className="topic-panel topic-wait">
            <h2>Topic</h2>
            <p>Open a term, then a topic, then a heading. The lesson, the quiz, and the question working open here.</p>
          </aside>
        )}
      </div>
    </div>
  );
}

function ChatIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
      <path fill="currentColor" d="M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v8A2.5 2.5 0 0 1 17.5 16H9l-4.2 3.2A.8.8 0 0 1 3.5 18.6V5.5Z" />
    </svg>
  );
}

function Exams({ onDone, startId = "", onFix }) {
  const [papers, setPapers] = useState([]);
  const [grade, setGrade] = useState("");
  const [open, setOpen] = useState(startId || null);

  function load() {
    api("/api/exams").then((data) => {
      setPapers(data.papers || []);
      setGrade(data.grade || "");
    });
  }
  useEffect(load, []);

  if (open) {
    return <Paper paperId={open} onClose={() => { setOpen(null); load(); onDone(); }} onFix={onFix} />;
  }

  return (
    <div>
      <p className="kicker">Grade {grade}</p>
      <h1>Examinations</h1>
      <p className="lede">Each term paper is 50 marks and prepares you for the mathematics exam. One question is shown at a time. After you submit, the marked script opens here. Parents see the score.</p>
      <div className="cards">
        {papers.map((paper) => (
          <button key={paper.id} className="card" type="button" onClick={() => setOpen(paper.id)}>
            <strong>Term {paper.term}</strong>
            <span>{paper.draft ? `Saved · question ${(paper.draft_index || 0) + 1}` : paper.score === null ? "Not written" : `${paper.score}/${paper.total} · ${when(paper.submitted_at)}`}</span>
            <span> · {paper.minutes} minutes</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function lineCount(marks) {
  const count = Number(marks) || 2;
  return Math.max(2, Math.min(8, count - 1));
}

function stepsFor(value, marks) {
  const minimum = lineCount(marks);
  let lines = [];
  if (Array.isArray(value)) lines = value.map((step) => String(step));
  else if (typeof value === "string" && value.length) lines = value.split("\n");
  while (lines.length < minimum) lines.push("");
  return lines;
}

function writtenSteps(value) {
  const lines = Array.isArray(value) ? value : String(value || "").split("\n");
  return lines.map((step) => String(step).trim()).filter(Boolean);
}

function stampMillis(value) {
  const [date, time] = String(value || "").split(" ");
  const [year, month, day] = date.split("-").map(Number);
  const [hour, minute, second] = (time || "0:0:0").split(":").map(Number);
  if (!year || !month || !day) return Date.now();
  return new Date(year, month - 1, day, hour || 0, minute || 0, second || 0).getTime();
}

function PaperClock({ startedAt, minutes, tick }) {
  const total = (Number(minutes) || 60) * 60 * 1000;
  const left = startedAt ? Math.max(0, stampMillis(startedAt) + total - tick) : total;
  const mins = Math.floor(left / 60000);
  const secs = Math.floor((left % 60000) / 1000);
  const label = `${mins}:${String(secs).padStart(2, "0")}`;
  if (startedAt && left === 0) return <p className="clock up">Time is up</p>;
  return <p className="clock">{label} left</p>;
}

function fixPrompt(question) {
  const steps = Array.isArray(question.working) ? question.working : String(question.working || "").split("\n");
  const lines = steps.map((step) => (typeof step === "object" ? step.text : step)).map((step) => String(step || "").trim()).filter(Boolean);
  return [
    question.prompt,
    "",
    "My steps:",
    ...(lines.length ? lines : ["(none written)"]),
    "",
    `My answer: ${question.given || "—"}`,
    "Show what to keep and what to fix.",
  ].join("\n");
}

function Paper({ paperId, onClose, onFix }) {
  const [paper, setPaper] = useState(null);
  const [answers, setAnswers] = useState({});
  const [working, setWorking] = useState({});
  const [hints, setHints] = useState({});
  const [index, setIndex] = useState(0);
  const [marked, setMarked] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [ready, setReady] = useState(false);
  const [saved, setSaved] = useState("");
  const [startedAt, setStartedAt] = useState("");
  const [tick, setTick] = useState(Date.now());
  const [stepFocus, setStepFocus] = useState(0);

  useEffect(() => {
    setReady(false);
    api(`/api/exams/${paperId}`).then((data) => {
      setPaper(data);
      if (data.draft) {
        setAnswers(data.draft.answers || {});
        setWorking(data.draft.working || {});
        const count = data.questions?.length || 1;
        setIndex(Math.min(Number(data.draft.index) || 0, count - 1));
        setStartedAt(data.draft.started_at || "");
        setSaved("Saved");
      } else if (data.latest?.questions?.length) {
        setMarked(data.latest);
      }
      setReady(true);
    });
  }, [paperId]);

  useEffect(() => {
    if (!ready || marked) return undefined;
    const timer = setTimeout(() => {
      api(`/api/exams/${paperId}/draft`, {
        method: "PUT",
        json: { index, answers, working },
      }).then((draft) => {
        setSaved("Saved");
        if (draft?.started_at) setStartedAt((current) => current || draft.started_at);
      }).catch(() => setSaved(""));
    }, 400);
    return () => clearTimeout(timer);
  }, [ready, marked, paperId, index, answers, working]);

  useEffect(() => {
    setStepFocus(0);
  }, [index]);

  useEffect(() => {
    if (!startedAt || marked) return undefined;
    const timer = setInterval(() => setTick(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [startedAt, marked]);

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const data = await api(`/api/exams/${paperId}/submit`, { method: "POST", json: { answers, working } });
      setMarked(data);
      setIndex(0);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  if (!paper) return <p>Opening the paper…</p>;
  const questions = marked?.questions || paper.questions || [];
  const question = questions[index];
  if (!question) return <p>This paper has no questions.</p>;
  const last = index === questions.length - 1;
  const answered = questions.filter((item) => String(answers[item.id] || "").trim()).length;
  const lines = stepsFor(working[question.id], question.marks);

  function setLines(next) {
    setWorking({ ...working, [question.id]: next });
  }

  function writeStep(sentence) {
    const next = lines.slice();
    let target = stepFocus;
    if (target < 0 || target >= next.length) target = 0;
    if (String(next[target] || "").trim()) {
      const empty = next.findIndex((line) => !String(line).trim());
      if (empty >= 0) target = empty;
      else {
        next.push(sentence);
        setLines(next);
        setStepFocus(next.length - 1);
        return;
      }
    }
    next[target] = sentence;
    setLines(next);
    setStepFocus(target);
  }

  function putNumber(value) {
    const next = lines.slice();
    const target = Math.min(Math.max(stepFocus, 0), next.length - 1);
    const current = String(next[target] || "").trim();
    next[target] = current ? `${current} ${value}` : value;
    setLines(next);
  }

  return (
    <form onSubmit={submit}>
      <div className="row">
        <button className="quiet" type="button" onClick={onClose}>Back to the term list</button>
        {marked ? <button className="quiet" type="button" onClick={() => window.print()}>Print</button> : null}
        {marked ? (
          <button className="quiet" type="button" onClick={() => { setMarked(null); setAnswers({}); setWorking({}); setIndex(0); setStartedAt(""); }}>
            Write it again
          </button>
        ) : null}
      </div>
      <div className={marked ? "" : "paper-desk"}>
      <article className="paper paper-script">
        <header className="paper-top">
          <div>
            <p className="kicker">Mathematics · Question {index + 1} of {questions.length}</p>
            <h1>Grade {paper.grade} · Term {paper.term}</h1>
          </div>
          <div>
            <p>{question.marks} {question.marks === 1 ? "mark" : "marks"}</p>
            {marked ? <p>{paper.total} marks · {paper.minutes} minutes</p> : <PaperClock startedAt={startedAt} minutes={paper.minutes} tick={tick} />}
          </div>
        </header>
        {paper.latest?.score !== undefined && paper.latest?.score !== null && !marked ? (
          <p>Previous result: {paper.latest.score}/{paper.latest.total} on {when(paper.latest.submitted_at)}. A new submission becomes the result parents and teachers see.</p>
        ) : null}
        {marked ? <p className="final"><span>Result</span> {marked.score}/{marked.total}</p> : <p className="meta">{answered} of {questions.length} final answers entered.{saved ? ` · ${saved}` : ""}</p>}
        <div className="step-scroll">
          <div className="question">
            <p className="prompt"><strong>{index + 1}.</strong> {question.prompt}</p>
            {marked ? (
              <div className={markClass(question)}>
                <strong>{markSummary(question)}</strong>
                <StepRead steps={question.steps_marked?.length ? question.steps_marked : question.working} />
                <p>Your answer: {question.given || "—"}</p>
                <p>Answer: {question.answer}</p>
                {question.awarded < question.marks && onFix ? (
                  <button className="quiet" type="button" onClick={() => onFix(fixPrompt(question))}>Fix this one</button>
                ) : null}
                <ol>{question.memo?.map((step) => <li key={step}>{step}</li>)}</ol>
              </div>
            ) : (
              <>
                <button
                  className="quiet"
                  type="button"
                  onClick={() => setHints({ ...hints, [question.id]: !hints[question.id] })}
                >
                  {hints[question.id] ? "Hide hint" : "Hint"}
                </button>
                {hints[question.id] ? <p className="hint-box">{question.hint}</p> : null}
                <p className="meta">Method · one step on each line</p>
                <ol className="step-lines">
                  {lines.map((line, lineIndex) => (
                    <li key={`${question.id}-${lineIndex}`} className={stepFocus === lineIndex ? "on" : ""}>
                      <input
                        aria-label={`Step ${lineIndex + 1}`}
                        value={line}
                        placeholder={`Step ${lineIndex + 1}`}
                        onFocus={() => setStepFocus(lineIndex)}
                        onChange={(event) => {
                          const next = lines.slice();
                          next[lineIndex] = event.target.value;
                          setLines(next);
                        }}
                      />
                      {lines.length > lineCount(question.marks) ? (
                        <button
                          className="quiet step-remove"
                          type="button"
                          aria-label={`Remove step ${lineIndex + 1}`}
                          onClick={() => setLines(lines.filter((_, item) => item !== lineIndex))}
                        >
                          Remove
                        </button>
                      ) : null}
                    </li>
                  ))}
                </ol>
                <button className="quiet" type="button" onClick={() => setLines([...lines, ""])}>Add a step</button>
              </>
            )}
          </div>
        </div>
        <div className="paper-foot">
          {marked ? null : (
            <label className="field">
              <span>Final answer</span>
              <input
                aria-label={`Answer ${index + 1}`}
                value={answers[question.id] || ""}
                onChange={(event) => setAnswers({ ...answers, [question.id]: event.target.value })}
              />
            </label>
          )}
          {error ? <p className="bad">{error}</p> : null}
          <div className="paper-nav">
            <button className="quiet" type="button" disabled={index === 0} onClick={() => setIndex(index - 1)}>Previous</button>
            {marked || !last ? (
              <button className="primary" type="button" disabled={last} onClick={() => setIndex(index + 1)}>Next question</button>
            ) : (
              <button className="primary" type="submit" disabled={busy}>{busy ? "Marking…" : "Submit the paper"}</button>
            )}
          </div>
        </div>
      </article>
      {marked ? null : (
        <Calculator key={question.id} stepNumber={Math.min(stepFocus, lines.length - 1) + 1} onWrite={writeStep} onNumber={putNumber} />
      )}
      </div>
    </form>
  );
}

function markClass(question) {
  if (question.awarded === question.marks) return "verdict good";
  if (question.awarded > 0) return "verdict part";
  return "verdict bad";
}

function markSummary(question) {
  const score = `${question.awarded}/${question.marks}`;
  if (question.correct) return `${score} · answer correct`;
  if (question.method_marks) {
    return `${score} · method ${question.method_awarded}/${question.method_marks} · answer ${question.answer_awarded}/${question.answer_marks}`;
  }
  return `${score} · incorrect`;
}

function StepRead({ steps }) {
  const marked = Array.isArray(steps) && steps.some((step) => step && typeof step === "object");
  const lines = marked
    ? steps.map((step) => ({ text: String(step.text || "").trim(), earned: Number(step.earned) || 0 })).filter((step) => step.text)
    : writtenSteps(steps).map((step) => ({ text: step, earned: null }));
  if (!lines.length) return null;
  return (
    <ol className="step-lines readonly">
      {lines.map((step, lineIndex) => (
        <li key={lineIndex} className={step.earned ? "earned" : step.earned === 0 ? "missed" : ""}>
          {step.text}{step.earned ? ` · ${step.earned}` : ""}
        </li>
      ))}
    </ol>
  );
}

function Progress({ progress }) {
  if (!progress) return <p>Gathering progress…</p>;
  return (
    <div className="stack">
      <div>
        <p className="kicker">This week</p>
        <h1>Progress</h1>
      </div>
      <div className="stats">
        <div className="stat"><b>{progress.week.questions}</b><span>Questions asked</span></div>
        <div className="stat"><b>{progress.week.practised}</b><span>Answers marked</span></div>
        <div className="stat"><b>{percent(progress.week.accuracy)}</b><span>Accuracy</span></div>
      </div>
      {progress.ready?.length ? (
        <section className="panel">
          <h2>Ready</h2>
          {progress.ready.map((item) => (
            <p key={item.id}><strong>{item.name}</strong> · Term {item.term} · Two short questions correct. Safe to move on.</p>
          ))}
        </section>
      ) : null}
      <section className="panel">
        <h2>Focus</h2>
        {progress.focus.length === 0 ? <p>Keep working through the current term.</p> : null}
        {progress.focus.map((item) => (
          <p key={item.id}><strong>{item.name}</strong> · Term {item.term} · {item.reason}</p>
        ))}
      </section>
      {progress.terms.map((term) => (
        <section key={term.term}>
          <h2>Term {term.term}</h2>
          {term.topics.map((topic) => (
            <div className="topic-line" key={topic.id}>
              <span>{topic.name}</span>
              <span className={topic.ready ? "ready-mark" : ""}>{topic.ready ? "Ready" : topic.attempted ? `${topic.correct}/${topic.attempted}` : "Not yet"}</span>
              <div className="track"><span style={{ width: `${Math.round((topic.accuracy || 0) * 100)}%` }} /></div>
            </div>
          ))}
        </section>
      ))}
      <section>
        <h2>Recent questions</h2>
        <ul className="activity">
          {progress.questions.map((item) => (
            <li key={item.id}><span>{item.body}</span><span>{item.topic_name} · {when(item.created_at)}</span></li>
          ))}
        </ul>
      </section>
    </div>
  );
}
