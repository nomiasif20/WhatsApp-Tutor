import { useRef, useState } from "react";
import { api } from "../api";

const DOORS = [
  {
    id: "student",
    title: "Students",
    line: "Ask a question, try one more, and write the paper.",
    mark: "🧑‍🎓",
    steps: ["Ask one mathematics question", "Try the follow-up", "Write the term paper"],
  },
  {
    id: "teacher",
    title: "Teacher",
    line: "See who is stuck, open their chat, and read the paper.",
    mark: "👩‍🏫",
    steps: ["See who is stuck this week", "Open that student's chat", "Read the marked paper"],
  },
  {
    id: "parent",
    title: "Parents",
    line: "Read the weekly note and the examination scores.",
    mark: "👨‍👩‍👧",
    steps: ["Read this week's note", "See each term score", "The questions stay with your child"],
  },
  {
    id: "admin",
    title: "Admin",
    line: "Create accounts and connect the phone line.",
    mark: "🏫",
    steps: ["Create each account", "Set the grade and the parent", "Connect the phone line"],
  },
];

const SAMPLES = [
  {
    prompt: "Calculate 15% of 240.",
    accept: ["36"],
    method: "15% means 15/100. 240 × 15/100 = 36.",
  },
  {
    prompt: "Find the HCF of 84 and 126.",
    accept: ["42"],
    method: "The highest factor shared by 84 and 126 is 42.",
  },
  {
    prompt: "Calculate 8.4 − 2.75.",
    accept: ["5.65", "5,65"],
    method: "8.40 − 2.75 = 5.65.",
  },
];

const ROLE_NAME = {
  student: "Students",
  teacher: "Teacher",
  parent: "Parents",
  admin: "Admin",
};

function sameAnswer(given, accept) {
  const clean = (value) => String(value).trim().toLowerCase().replace(/\s+/g, "").replace(",", ".");
  const got = clean(given);
  return accept.some((item) => clean(item) === got);
}

function TryQuestion() {
  const [index, setIndex] = useState(0);
  const [answer, setAnswer] = useState("");
  const [result, setResult] = useState(null);
  const sample = SAMPLES[index];

  function check(event) {
    event.preventDefault();
    setResult(sameAnswer(answer, sample.accept) ? "good" : "bad");
  }

  function another() {
    setIndex((current) => (current + 1) % SAMPLES.length);
    setAnswer("");
    setResult(null);
  }

  return (
    <form className="try-card" onSubmit={check}>
      <p className="kicker">Try one, no sign-in</p>
      <p className="try-prompt">{sample.prompt}</p>
      <div className="try-row">
        <label className="sr" htmlFor="try-answer">Your answer</label>
        <input
          id="try-answer"
          value={answer}
          placeholder="Your answer"
          onChange={(event) => {
            setAnswer(event.target.value);
            setResult(null);
          }}
        />
        <button className="primary" type="submit" disabled={!answer.trim()}>Check</button>
      </div>
      <p className={result ? `verdict ${result}` : "try-wait"} aria-live="polite">
        {result === "good" ? `Correct. ${sample.method}` : null}
        {result === "bad" ? `Not this time. The answer is ${sample.accept[0]}. ${sample.method}` : null}
        {!result ? "The check uses the same short method as the desk." : null}
      </p>
      <button className="quiet" type="button" onClick={another}>Another question</button>
    </form>
  );
}

export default function Gate({ onEnter }) {
  const [door, setDoor] = useState(null);
  const [active, setActive] = useState(DOORS[0].id);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const doorRefs = useRef([]);
  const chosen = DOORS.find((item) => item.id === active) || DOORS[0];

  function moveDoor(event, index) {
    const columns = window.matchMedia("(max-width: 720px)").matches ? 1 : 2;
    const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: columns, ArrowUp: -columns }[event.key];
    if (!step) return;
    const next = index + step;
    if (next < 0 || next >= DOORS.length) return;
    event.preventDefault();
    setActive(DOORS[next].id);
    doorRefs.current[next]?.focus();
  }

  function choose(next) {
    setDoor(next);
    setUsername("");
    setPassword("");
    setError("");
  }

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const session = await api("/api/session", {
        method: "POST",
        json: { username, password },
      });
      if (session.person?.role !== door.id) {
        sessionStorage.setItem("token", session.token);
        await api("/api/session", { method: "DELETE" }).catch(() => {});
        sessionStorage.removeItem("token");
        const home = ROLE_NAME[session.person?.role] || "another desk";
        setError(`This account opens on the ${home} sign-in.`);
        return;
      }
      onEnter(session);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  if (!door) {
    return (
      <div className="lobby">
        <header className="lobby-head">
          <p className="kicker">Mathematics</p>
          <h1>Choose your desk</h1>
          <p className="lede">Four sign-in pages. Open the one that matches your account.</p>
        </header>
        <div className="lobby-stage">
          <div className="doors">
            {DOORS.map((item, index) => (
              <button
                key={item.id}
                id={`door-${item.id}`}
                ref={(node) => { doorRefs.current[index] = node; }}
                className={`door door-${item.id}${active === item.id ? " on" : ""}`}
                type="button"
                aria-pressed={active === item.id}
                onMouseEnter={() => setActive(item.id)}
                onFocus={() => setActive(item.id)}
                onKeyDown={(event) => moveDoor(event, index)}
                onClick={() => choose(item)}
              >
                <span className="door-mark" aria-hidden="true">{item.mark}</span>
                <strong>{item.title}</strong>
                <span>{item.line}</span>
              </button>
            ))}
          </div>
          <aside className={`desk-preview door-${chosen.id}`} aria-live="polite">
            <p className="kicker">{chosen.title}</p>
            <ol>
              {chosen.steps.map((step) => <li key={step}>{step}</li>)}
            </ol>
            <p className="meta">Click the card to sign in.</p>
          </aside>
        </div>
        <TryQuestion />
      </div>
    );
  }

  return (
    <div className={`signin door-${door.id}`}>
      <div className="signin-stack">
        <button className="back-main" type="button" onClick={() => choose(null)}>← Back to main page</button>
      <form onSubmit={submit}>
        <span className="door-mark" aria-hidden="true">{door.mark}</span>
        <p className="kicker">{door.title}</p>
        <h1>Sign in</h1>
        <p className="lede">Use the username and password an administrator gave you.</p>
        <label className="field">
          <span>Username</span>
          <input
            autoComplete="username"
            value={username}
            onChange={(event) => setUsername(event.target.value)}
            required
          />
        </label>
        <label className="field">
          <span>Password</span>
          <input
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            required
          />
        </label>
        {error ? <p className="bad">{error}</p> : null}
        <button className="primary" type="submit" disabled={busy || !username.trim() || !password}>
          {busy ? "Checking…" : "Sign in"}
        </button>
      </form>
      </div>
    </div>
  );
}
