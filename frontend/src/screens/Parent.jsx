import { useEffect, useState } from "react";
import { api, percent, when } from "../api";

export default function Parent({ section = "progress", parentId = "", childId: preferred = "" }) {
  const [family, setFamily] = useState(null);
  const [childId, setChildId] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    setFamily(null);
    api("/api/family")
      .then((data) => {
        setFamily(data);
        const match = data.children.find((item) => item.student.id === preferred);
        setChildId(match?.student.id || data.children[0]?.student.id || null);
      })
      .catch((err) => setError(err.message));
  }, [parentId, preferred]);

  const child = family?.children.find((item) => item.student.id === childId);

  return (
    <>
      {error ? <p className="bad">{error}</p> : null}
      {!family && !error ? <p>Loading progress…</p> : null}
      {family && family.children.length > 1 ? (
        <div className="row">
          {family.children.map((item) => (
            <button key={item.student.id} className={item.student.id === childId ? "primary" : "quiet"} type="button" onClick={() => setChildId(item.student.id)}>
              {item.student.name}
            </button>
          ))}
        </div>
      ) : null}
      {family && family.children.length === 0 ? <p>This parent has no students linked yet.</p> : null}
      {child && section === "progress" ? (
        <ChildProgress child={child} phoneReady={family.phone_ready} whatsappReady={family.whatsapp_ready} />
      ) : null}
      {child && section === "exams" ? <ChildExams child={child} /> : null}
    </>
  );
}

function ChildProgress({ child, phoneReady, whatsappReady }) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  async function sendWeek() {
    setBusy(true);
    setNote("");
    try {
      await api("/api/family/week", { method: "POST" });
      setNote("The weekly note was sent on WhatsApp.");
    } catch (err) {
      setNote(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack">
      <div>
        <p className="kicker">Grade {child.student.grade} · Mathematics</p>
        <h1>{child.student.name}</h1>
        <p className="lede">Your child practises for the mathematics exam with the chatbot on the desk and on WhatsApp. You see the topics, the accuracy, and the paper score. The wording of each question stays with your child.</p>
      </div>
      <section className="panel">
        <h2>This week</h2>
        <p>{child.week_note}</p>
        {phoneReady && whatsappReady ? (
          <button className="primary" type="button" disabled={busy} onClick={sendWeek}>
            {busy ? "Sending…" : "Send on WhatsApp"}
          </button>
        ) : (
          <p className="meta">{phoneReady ? "The WhatsApp line is not connected yet." : "Add a WhatsApp number under Account to send this note."}</p>
        )}
        {note ? <p>{note}</p> : null}
      </section>
      <div className="stats">
        <div className="stat"><b>{child.week.questions}</b><span>Questions this week</span></div>
        <div className="stat"><b>{child.week.practised}</b><span>Answers marked</span></div>
        <div className="stat"><b>{percent(child.week.accuracy)}</b><span>Accuracy this week</span></div>
      </div>
      {child.ready?.length ? (
        <section className="panel">
          <h2>Ready</h2>
          {child.ready.map((item) => (
            <p key={item.id}><strong>{item.name}</strong> · Term {item.term} · Two short questions correct. Safe to move on.</p>
          ))}
        </section>
      ) : null}
      <section className="panel">
        <h2>Suggested focus</h2>
        {child.focus.length === 0 ? <p>No focus area yet. New work will appear here.</p> : null}
        {child.focus.map((item) => (
          <p key={item.id}><strong>{item.name}</strong> · Term {item.term} · {item.reason}</p>
        ))}
      </section>
      {child.terms.map((term) => (
        <section key={term.term}>
          <h2>Term {term.term}</h2>
          {term.topics.map((topic) => (
            <div className="topic-line" key={topic.id}>
              <span>{topic.name}</span>
              <span className={topic.ready ? "ready-mark" : ""}>{topic.ready ? "Ready" : topic.attempted ? `${topic.correct} correct of ${topic.attempted}` : "Not yet"}</span>
              <div className="track"><span style={{ width: `${Math.round((topic.accuracy || 0) * 100)}%` }} /></div>
            </div>
          ))}
        </section>
      ))}
      <section>
        <h2>Recent activity</h2>
        <ul className="activity">
          {child.recent.map((item, index) => (
            <li key={`${item.created_at}-${index}`}>
              <span>
                {item.kind === "paper" ? item.topic_name : item.kind === "question" ? `Asked about ${item.topic_name}` : item.kind === "exam" ? `Examination · ${item.topic_name}` : `Practice · ${item.topic_name}`}
                {item.correct === 1 ? <span className="good"> · correct</span> : null}
                {item.correct === 0 ? <span className="bad"> · to revisit</span> : null}
                {item.score !== undefined ? ` · ${item.score}/${item.total}` : ""}
              </span>
              <span>{when(item.created_at)}</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

function ChildExams({ child }) {
  return (
    <div>
      <p className="kicker">Grade {child.student.grade}</p>
      <h1>Examinations</h1>
      <p className="lede">Scores for each term paper. The memorandum stays with the student and the teacher.</p>
      <div className="cards">
        {child.exams.map((paper) => (
          <article key={paper.id} className="card">
            <strong>Term {paper.term}</strong>
            <span>{paper.score === null ? "Not written yet" : `${paper.score} / ${paper.total}`}</span>
            {paper.submitted_at ? <span> · {when(paper.submitted_at)}</span> : null}
          </article>
        ))}
      </div>
    </div>
  );
}
