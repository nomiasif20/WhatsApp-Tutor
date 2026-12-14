import { Fragment, useEffect, useRef, useState } from "react";
import { api, gradeLabel, percent } from "../api";
import TopicGuide from "../TopicGuide.jsx";

export default function Teacher({ section = "class", onOpenDesk }) {
  return (
    <>
      {section === "class" && <ClassView onOpenDesk={onOpenDesk} />}
      {section === "curriculum" && <Curriculum />}
      {section === "papers" && <Papers />}
    </>
  );
}

function ClassView({ onOpenDesk }) {
  const [students, setStudents] = useState(null);
  const [grade, setGrade] = useState(0);
  const [open, setOpen] = useState(null);
  const [script, setScript] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api("/api/class").then((data) => setStudents(data.students)).catch((err) => setError(err.message));
  }, []);

  if (error) return <p className="bad">{error}</p>;
  if (!students) return <p>Loading the class…</p>;
  const visible = students.filter((student) => !grade || student.grade === grade);

  return (
    <div className="stack">
      <div>
        <p className="kicker">Your class</p>
        <h1>Who is preparing</h1>
        <p className="lede">Each row is a student practising for the mathematics exam. Open the desk to use the chatbot with them, or open a script to see the method marks. The wording of a private question stays in that student’s chat.</p>
      </div>
      <div className="row">
        {[0, 7, 8, 9].map((value) => (
          <button key={value} className={grade === value ? "primary" : "quiet"} type="button" onClick={() => setGrade(value)}>
            {value ? `Grade ${value}` : "All grades"}
          </button>
        ))}
      </div>
      <div className="table-scroll">
      <table>
        <thead>
          <tr>
            <th>Student</th>
            <th>Grade</th>
            <th>This week</th>
            <th>Accuracy</th>
            <th>Focus</th>
            <th>Latest paper</th>
          </tr>
        </thead>
        <tbody>
          {visible.map((student) => {
            const latest = student.exams.filter((paper) => paper.score !== null).sort((a, b) => (a.submitted_at < b.submitted_at ? 1 : -1))[0];
            return (
              <Fragment key={student.id}>
                <tr className="button" onClick={() => setOpen(open === student.id ? null : student.id)}>
                  <td>
                    <strong>{student.name}</strong><br /><span className="meta">{student.parent}</span>
                    {student.attention?.[0] ? <><br /><span className="meta">{student.attention[0]}</span></> : null}
                  </td>
                  <td>{student.grade}</td>
                  <td>{student.week.questions} questions · {student.week.practised} marked</td>
                  <td>{percent(student.week.accuracy)}</td>
                  <td>{student.focus.map((item) => item.name).join(", ") || "—"}</td>
                  <td>{latest ? `Term ${latest.term} · ${latest.score}/${latest.total}` : "None yet"}</td>
                </tr>
                {open === student.id ? (
                  <tr>
                    <td colSpan={6} className="detail">
                      <div className="row">
                        {onOpenDesk ? (
                          <button className="primary" type="button" onClick={() => onOpenDesk(student)}>Open chat</button>
                        ) : null}
                        {student.exams.filter((paper) => paper.score !== null).map((paper) => (
                          <button
                            key={paper.id}
                            className="quiet"
                            type="button"
                            onClick={() => setScript({ studentId: student.id, name: student.name, paper })}
                          >
                            Term {paper.term} script
                          </button>
                        ))}
                      </div>
                      {script?.studentId === student.id ? <Script target={script} onClose={() => setScript(null)} /> : null}
                      {student.terms.map((term) => (
                        <div key={term.term}>
                          <strong>Term {term.term}</strong>
                          {term.topics.map((topic) => (
                            <div className="topic-line" key={topic.id}>
                              <span>{topic.name}</span>
                              <span className={topic.ready ? "ready-mark" : ""}>{topic.ready ? "Ready" : topic.attempted ? `${topic.correct}/${topic.attempted}` : "Not yet"}</span>
                              <div className="track"><span style={{ width: `${Math.round((topic.accuracy || 0) * 100)}%` }} /></div>
                            </div>
                          ))}
                        </div>
                      ))}
                    </td>
                  </tr>
                ) : null}
              </Fragment>
            );
          })}
        </tbody>
      </table>
      </div>
    </div>
  );
}

function Script({ target, onClose }) {
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    setResult(null);
    api(`/api/exams/${target.paper.id}/script/${target.studentId}`)
      .then(setResult)
      .catch((err) => setError(err.message));
  }, [target]);

  return (
    <article className="sheet stack">
      <div className="row">
        <h3>{target.name} · Term {target.paper.term}</h3>
        <button className="quiet" type="button" onClick={onClose}>Close script</button>
      </div>
      {error ? <p className="bad">{error}</p> : null}
      {!result && !error ? <p>Opening the script…</p> : null}
      {result ? <p className="final"><span>Result</span> {result.score}/{result.total}</p> : null}
      {result && !result.questions?.length ? <p>This earlier paper has a score, and the working was not stored.</p> : null}
      {result?.questions?.map((question, index) => (
        <div className="question" key={question.id || index}>
          <p className="prompt"><strong>{index + 1}.</strong> {question.prompt}</p>
          <div className={question.awarded === question.marks ? "verdict good" : question.awarded > 0 ? "verdict part" : "verdict bad"}>
            <strong>
              {question.awarded}/{question.marks}
              {question.correct ? " · answer correct" : question.method_marks ? ` · method ${question.method_awarded}/${question.method_marks} · answer ${question.answer_awarded}/${question.answer_marks}` : " · incorrect"}
            </strong>
            <StepRead steps={question.steps_marked?.length ? question.steps_marked : question.working} />
            <p>Answer given: {question.given || "—"}</p>
            <p>Memorandum: {question.answer}</p>
          </div>
        </div>
      ))}
    </article>
  );
}

function StepRead({ steps }) {
  const marked = Array.isArray(steps) && steps.some((step) => step && typeof step === "object");
  const lines = marked
    ? steps.map((step) => ({ text: String(step.text || "").trim(), earned: Number(step.earned) || 0 })).filter((step) => step.text)
    : (Array.isArray(steps) ? steps : String(steps || "").split("\n")).map((step) => String(step).trim()).filter(Boolean).map((step) => ({ text: step, earned: null }));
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

function Curriculum() {
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [grade, setGrade] = useState("");
  const [description, setDescription] = useState("");
  const [file, setFile] = useState(null);
  const [filter, setFilter] = useState(8);
  const [topic, setTopic] = useState(null);
  const [pane, setPane] = useState("lesson");

  function choose(item, next) {
    setTopic(item);
    setPane(next);
  }

  function load() {
    return api("/api/curriculum").then(setStatus);
  }
  useEffect(() => { load().catch((err) => setError(err.message)); }, []);

  async function retrain() {
    setBusy(true);
    setError("");
    setMessage("Reading the curriculum files. This can take a few minutes.");
    try {
      const summary = await api("/api/curriculum/train", { method: "POST" });
      setMessage(`Trained ${summary.trained} document${summary.trained === 1 ? "" : "s"}. ${summary.unchanged} were already current.`);
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function upload(event) {
    event.preventDefault();
    if (!file) return;
    setBusy(true);
    setError("");
    try {
      const body = new FormData();
      body.set("file", file);
      body.set("description", description);
      body.set("grade", grade);
      await api("/api/curriculum/upload", { method: "POST", body });
      setDescription("");
      setFile(null);
      setMessage("The file is now part of the training set.");
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  if (!status && !error) return <p>Loading the curriculum…</p>;

  const coverage = (status?.coverage || []).filter((item) => item.grade === filter);

  return (
    <div className="stack">
      <div>
        <p className="kicker">Training set</p>
        <h1>Curriculum</h1>
        <p className="lede">The curriculum files are read into short passages. On the desk, a question shows a matching passage and its page.</p>
      </div>
      <div className="row">
        <button className="primary" type="button" onClick={retrain} disabled={busy}>
          {busy ? "Training…" : "Train the curriculum files"}
        </button>
      </div>
      {message ? <p>{message}</p> : null}
      {error ? <p className="bad">{error}</p> : null}
      <div className="split">
        <div className="table-scroll">
        <table>
          <thead>
            <tr><th>Kind</th><th>Grade</th><th>Pages</th><th>Passages</th></tr>
          </thead>
          <tbody>
            {(status?.documents || []).map((document) => (
              <tr key={document.id}>
                <td>{document.kind}</td>
                <td>{gradeLabel(document.grade)}</td>
                <td>{document.pages}</td>
                <td>{document.chunk_count}</td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
        <form className="panel" onSubmit={upload}>
          <h2>Add a document</h2>
          <p>PDF files are read as text. For an image, describe what it teaches so the topic match can use it.</p>
          <label className="field">
            <span>File</span>
            <input type="file" accept=".pdf,image/png,image/jpeg,image/webp" onChange={(event) => setFile(event.target.files?.[0] || null)} />
          </label>
          <label className="field">
            <span>Grade</span>
            <select value={grade} onChange={(event) => setGrade(event.target.value)}>
              <option value="">Grades 7–9</option>
              <option value="7">Grade 7</option>
              <option value="8">Grade 8</option>
              <option value="9">Grade 9</option>
            </select>
          </label>
          <label className="field">
            <span>What should be learned from this file?</span>
            <textarea rows={4} value={description} onChange={(event) => setDescription(event.target.value)} />
          </label>
          <button className="primary" disabled={busy || !file}>Add to the training set</button>
        </form>
      </div>
      <section>
        <div className="row">
          <h2>Passages by topic</h2>
          {[7, 8, 9].map((value) => (
            <button key={value} className={filter === value ? "primary" : "quiet"} type="button" onClick={() => { setFilter(value); setTopic(null); }}>Grade {value}</button>
          ))}
        </div>
        <div className="topic-desk">
          <div className="coverage">
            {coverage.map((item) => {
              const open = topic?.concept === item.concept && topic?.grade === item.grade;
              return (
                <div className={open ? "cov on" : "cov"} key={`${item.grade}-${item.concept}`}>
                  <button className="cov-name" type="button" onClick={() => choose(item, "lesson")}>
                    Term {item.term} · {item.name}
                  </button>
                  <span>{item.passages}</span>
                  <button
                    className={open && pane === "chat" ? "topic-chat on" : "topic-chat"}
                    type="button"
                    aria-label={`Open the ${item.name} chatbot`}
                    title={`${item.name} chatbot`}
                    onClick={() => choose(item, "chat")}
                  >
                    <ChatIcon />
                  </button>
                </div>
              );
            })}
          </div>
          {topic ? (
            <aside className="topic-panel">
              <div className="chat-head">
                <div>
                  <p className="kicker">Grade {topic.grade} · Term {topic.term}</p>
                  <h2>{topic.name}</h2>
                </div>
                <button className="quiet" type="button" onClick={() => setTopic(null)}>Close</button>
              </div>
              <div className="path-tabs" role="tablist" aria-label="Topic">
                <button className={pane === "lesson" ? "primary" : "quiet"} type="button" onClick={() => setPane("lesson")}>Lesson</button>
                <button className={pane === "chat" ? "primary" : "quiet"} type="button" onClick={() => setPane("chat")}>Chatbot</button>
              </div>
              {pane === "chat" ? <TopicChat topic={topic} embedded /> : <StaffLesson topic={topic} />}
            </aside>
          ) : (
            <aside className="topic-panel topic-wait">
              <h2>Topic</h2>
              <p>Select a topic. The heading, the ideas, and a different example for each idea open here. The chat icon still opens the chatbot for that topic.</p>
            </aside>
          )}
        </div>
      </section>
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

function StaffLesson({ topic }) {
  const [lesson, setLesson] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancel = false;
    setLesson(null);
    setError("");
    api(`/api/curriculum/lesson?grade=${topic.grade}&concept=${topic.concept}`)
      .then((data) => { if (!cancel) setLesson(data); })
      .catch((err) => { if (!cancel) setError(err.message); });
    return () => { cancel = true; };
  }, [topic.grade, topic.concept]);

  if (error) return <p className="bad">{error}</p>;
  if (!lesson) return <p>Opening the lesson…</p>;
  return (
    <div className="topic-lesson">
      <p>{lesson.topic?.note}</p>
      <TopicGuide key={lesson.topic?.id} topic={lesson.topic} steps={lesson.steps} guides={lesson.guides} mistakes={lesson.mistakes} example={lesson.example} />
    </div>
  );
}

function TopicChat({ topic, onClose, embedded = false }) {
  const [messages, setMessages] = useState([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const thread = useRef(null);
  const box = useRef(null);
  const panel = useRef(null);

  useEffect(() => {
    let cancel = false;
    setMessages([]);
    setError("");
    api(`/api/curriculum/topic-chat?grade=${topic.grade}&concept=${topic.concept}`)
      .then((data) => { if (!cancel) setMessages(data.messages || []); })
      .catch((err) => { if (!cancel) setError(err.message); });
    return () => { cancel = true; };
  }, [topic.grade, topic.concept]);

  useEffect(() => {
    box.current?.focus();
    panel.current?.scrollIntoView({ block: "nearest" });
  }, [topic.grade, topic.concept]);

  useEffect(() => {
    if (thread.current) thread.current.scrollTop = thread.current.scrollHeight;
  }, [messages, busy]);

  async function send(event) {
    event.preventDefault();
    const question = text.trim();
    if (!question || busy) return;
    setBusy(true);
    setError("");
    setText("");
    try {
      const data = await api("/api/curriculum/topic-chat", {
        method: "POST",
        json: { grade: topic.grade, concept: topic.concept, text: question },
      });
      setMessages(data.messages || []);
    } catch (err) {
      setError(err.message);
      setText(question);
    } finally {
      setBusy(false);
    }
  }

  const threadBody = (
    <>
      {embedded ? <p className="meta">This chatbot answers only {topic.name}.</p> : (
        <div className="chat-head">
          <span className="avatar" aria-hidden="true"><ChatIcon /></span>
          <div>
            <h2>Grade {topic.grade} · Term {topic.term} · {topic.name}</h2>
            <p>This chatbot answers only {topic.name}.</p>
          </div>
          <button className="quiet" type="button" onClick={onClose}>Close</button>
        </div>
      )}
      <div className="thread" ref={thread}>
        {!messages.length ? <p className="day-chip">Ask a question about {topic.name}.</p> : null}
        {messages.map((message) => (
          <div className={message.direction === "in" ? "msg mine" : "msg theirs"} key={message.id}>
            <span className="avatar" aria-hidden="true">{message.direction === "in" ? "🧑‍🏫" : "👩‍🏫"}</span>
            <div className={message.direction === "in" ? "bubble mine" : "bubble theirs"}>{message.body}</div>
          </div>
        ))}
      </div>
      {error ? <p className="bad">{error}</p> : null}
      <form className="chat-compose" onSubmit={send}>
        <input
          value={text}
          onChange={(event) => setText(event.target.value)}
          ref={box}
          placeholder={`Ask about ${topic.name}`}
          aria-label={`Ask about ${topic.name}`}
        />
        <button className="primary" type="submit" disabled={busy || !text.trim()}>{busy ? "Sending…" : "Send"}</button>
      </form>
    </>
  );
  if (embedded) return <div className="topic-lesson" ref={panel}>{threadBody}</div>;
  return <section className="topic-panel" ref={panel}>{threadBody}</section>;
}

function SavedAnswers() {
  const [grade, setGrade] = useState("8");
  const [prompt, setPrompt] = useState("");
  const [answer, setAnswer] = useState("");
  const [steps, setSteps] = useState("");
  const [rows, setRows] = useState([]);
  const [gaps, setGaps] = useState([]);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  function load() {
    api("/api/memos").then((data) => setRows(data.memos || [])).catch((err) => setError(err.message));
    api("/api/memos/gaps").then((data) => setGaps(data.gaps || [])).catch((err) => setError(err.message));
  }

  useEffect(() => { load(); }, []);

  async function save(event) {
    event.preventDefault();
    setError("");
    setMessage("");
    try {
      await api("/api/memos", {
        method: "POST",
        json: { grade: grade === "all" ? null : Number(grade), prompt, answer, steps },
      });
      setPrompt("");
      setAnswer("");
      setSteps("");
      setMessage("Saved. The chatbot will use this answer.");
      load();
    } catch (err) {
      setError(err.message);
    }
  }

  function useQuestion(gap) {
    setGrade(String(gap.grade || "all"));
    setPrompt(gap.prompt);
    setAnswer("");
    setSteps("");
    setMessage("Add the correct answer, then save.");
    setError("");
  }

  async function remove(id) {
    setError("");
    try {
      await api(`/api/memos/${id}`, { method: "DELETE" });
      load();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <section className="paper">
      <header className="paper-top">
        <div>
          <p className="kicker">Chatbot answers</p>
          <h2>Saved questions</h2>
        </div>
      </header>
      <p className="lede">Paste a paper question and the correct answer. When a student asks that question, or almost the same words, the chatbot gives this answer.</p>
      <div>
        <h3>No saved answer this week</h3>
        <p>These questions had no saved answer, no calculated answer, and no matching page. Add the correct answer and the chatbot can use it next time.</p>
        {!gaps.length ? <p>Every question this week was answered from a saved answer, a calculation, or a curriculum page.</p> : null}
        {gaps.map((gap) => (
          <div className="question" key={`${gap.grade}-${gap.prompt}`}>
            <div className="q-head">
              <p><strong>Grade {gap.grade}.</strong> {gap.prompt}</p>
              <button className="quiet" type="button" onClick={() => useQuestion(gap)}>Use this question</button>
            </div>
            <p className="meta">Asked {gap.count} {gap.count === 1 ? "time" : "times"} this week.</p>
          </div>
        ))}
      </div>
      <form onSubmit={save}>
        <label className="field">
          <span>Grade</span>
          <select value={grade} onChange={(event) => setGrade(event.target.value)}>
            <option value="all">All grades</option>
            <option value="7">Grade 7</option>
            <option value="8">Grade 8</option>
            <option value="9">Grade 9</option>
          </select>
        </label>
        <label className="field">
          <span>Question</span>
          <textarea value={prompt} onChange={(event) => setPrompt(event.target.value)} placeholder="From the numbers 1, 3, 8, 15, 18, 23, 28 and 33 identify 2 even numbers" />
        </label>
        <label className="field">
          <span>Correct answer</span>
          <input value={answer} onChange={(event) => setAnswer(event.target.value)} placeholder="8 and 18" />
        </label>
        <label className="field">
          <span>Steps, one on each line. Optional.</span>
          <textarea value={steps} onChange={(event) => setSteps(event.target.value)} placeholder={"An even number divides by 2.\n8, 18 and 28 are even. The first two are 8 and 18."} />
        </label>
        <button className="primary" type="submit">Save this answer</button>
      </form>
      {message ? <p className="verdict good">{message}</p> : null}
      {error ? <p className="bad">{error}</p> : null}
      {rows.map((row) => (
        <div className="question" key={row.id}>
          <div className="q-head">
            <p><strong>{row.grade ? `Grade ${row.grade}` : "All grades"}.</strong> {row.prompt}</p>
            <button className="quiet" type="button" onClick={() => remove(row.id)}>Remove</button>
          </div>
          <p className="memo"><strong>Answer:</strong> {row.answer}</p>
          {row.steps ? <p>{row.steps}</p> : null}
        </div>
      ))}
    </section>
  );
}

function Papers() {
  const [grade, setGrade] = useState(8);
  const [term, setTerm] = useState(1);
  const [paper, setPaper] = useState(null);

  useEffect(() => {
    setPaper(null);
    api(`/api/exams/g${grade}-t${term}`).then(setPaper);
  }, [grade, term]);

  return (
    <div className="stack">
      <div>
        <p className="kicker">Memorandum included</p>
        <h1>Examinations</h1>
        <p className="lede">These are the term papers students write while preparing for the mathematics exam. Add a question and its correct answer below, and the chatbot uses that answer. This view is also the memorandum for each term paper.</p>
      </div>
      <SavedAnswers />
      <div className="row">
        {[7, 8, 9].map((value) => (
          <button key={value} className={grade === value ? "primary" : "quiet"} type="button" onClick={() => setGrade(value)}>Grade {value}</button>
        ))}
        {[1, 2, 3, 4].map((value) => (
          <button key={value} className={term === value ? "primary" : "quiet"} type="button" onClick={() => setTerm(value)}>Term {value}</button>
        ))}
      </div>
      {!paper ? <p>Opening the paper…</p> : (
        <article className="paper">
          <header className="paper-top">
            <div>
              <p className="kicker">Mathematics</p>
              <h2>Grade {paper.grade} · Term {paper.term}</h2>
            </div>
            <p>{paper.total} marks · {paper.minutes} minutes</p>
          </header>
          {paper.questions.map((question, index) => (
            <div className="question" key={question.id}>
              <div className="q-head">
                <p><strong>{index + 1}.</strong> {question.prompt}</p>
                <span className="marks">{question.marks}</span>
              </div>
              <p className="memo"><strong>Answer:</strong> {question.answer}</p>
              <ol>{question.memo?.map((step) => <li key={step}>{step}</li>)}</ol>
            </div>
          ))}
        </article>
      )}
    </div>
  );
}
