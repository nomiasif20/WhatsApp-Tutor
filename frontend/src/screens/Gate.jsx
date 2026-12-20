import { useRef, useState } from "react";
import { api } from "../api";

const DOORS = [
  {
    id: "student",
    title: "Students",
    line: "Learn, ask the tutor, and write the paper.",
  },
  {
    id: "teacher",
    title: "Teacher",
    line: "See who needs help and read the paper.",
  },
  {
    id: "parent",
    title: "Parents",
    line: "Read the weekly note and term scores.",
  },
  {
    id: "admin",
    title: "Admin",
    line: "Create accounts and connect the phone line.",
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

function DoorMark({ id }) {
  const paths = {
    student: "M12 12a4 4 0 1 0-4-4 4 4 0 0 0 4 4Zm0 2c-4 0-7 2-7 4.5V20h14v-1.5C19 16 16 14 12 14Z",
    teacher: "M4 5h16v11H4V5Zm2 13h12v2H6v-2Zm3-9h6v2H9V9Z",
    parent: "M8 11a3 3 0 1 0-3-3 3 3 0 0 0 3 3Zm8 0a3 3 0 1 0-3-3 3 3 0 0 0 3 3ZM4 19v-1.2C4 15.7 6.2 14 8.5 14h.2A5.4 5.4 0 0 0 7 18.8V19H4Zm13 0v-.2A5.4 5.4 0 0 0 15.3 14h.2c2.3 0 4.5 1.7 4.5 3.8V19h-3Z",
    admin: "M4 20V9l8-5 8 5v11h-6v-6h-4v6H4Z",
  };
  return (
    <svg className="door-mark" viewBox="0 0 24 24" aria-hidden="true">
      <path fill="currentColor" d={paths[id]} />
    </svg>
  );
}

function TryQuestion() {
  const [index, setIndex] = useState(0);
  const [answer, setAnswer] = useState("");
  const [result, setResult] = useState(null);
  const inputRef = useRef(null);
  const sample = SAMPLES[index];

  function check(event) {
    event.preventDefault();
    setResult(sameAnswer(answer, sample.accept) ? "good" : "bad");
  }

  function another() {
    setIndex((current) => (current + 1) % SAMPLES.length);
    setAnswer("");
    setResult(null);
    inputRef.current?.focus();
  }

  return (
    <form className="try-card" onSubmit={check}>
      <div className="try-head">
        <p className="kicker">Try a question</p>
        <span>{index + 1} of {SAMPLES.length}</span>
      </div>
      <p className="try-prompt">{sample.prompt}</p>
      <div className="try-row">
        <label className="sr" htmlFor="try-answer">Your answer</label>
        <input
          id="try-answer"
          ref={inputRef}
          value={answer}
          placeholder="Type your answer"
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
        {!result ? "No sign-in needed." : null}
      </p>
      <button className="quiet" type="button" onClick={another}>Next question</button>
    </form>
  );
}

function doorColumns() {
  if (window.matchMedia("(max-width: 720px)").matches) return 1;
  return 2;
}

export default function Gate({ onEnter }) {
  const [door, setDoor] = useState(null);
  const [active, setActive] = useState(DOORS[0].id);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const doorRefs = useRef([]);

  function moveDoor(event, index) {
    const columns = doorColumns();
    const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: columns, ArrowUp: -columns }[event.key];
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      choose(DOORS[index]);
      return;
    }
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
        <header className="lobby-bar">
          <strong>WhatsApp Tutor</strong>
        </header>
        <div className="lobby-main">
          <header className="lobby-head">
            <h1>WhatsApp Tutor for Mathematics</h1>
            <p className="lede">Choose your role to sign in.</p>
          </header>
          <div className="doors">
            {DOORS.map((item, index) => (
              <button
                key={item.id}
                id={`door-${item.id}`}
                ref={(node) => { doorRefs.current[index] = node; }}
                className={`door door-${item.id}${active === item.id ? " on" : ""}`}
                type="button"
                onMouseEnter={() => setActive(item.id)}
                onFocus={() => setActive(item.id)}
                onKeyDown={(event) => moveDoor(event, index)}
                onClick={() => choose(item)}
              >
                <span className="door-top">
                  <DoorMark id={item.id} />
                  <strong>{item.title}</strong>
                </span>
                <span className="door-line">{item.line}</span>
              </button>
            ))}
          </div>
          <TryQuestion />
        </div>
      </div>
    );
  }

  return (
    <div className={`signin door-${door.id}`}>
      <div className="signin-stack">
        <button className="back-main" type="button" onClick={() => choose(null)}>Back</button>
      <form onSubmit={submit}>
        <DoorMark id={door.id} />
        <p className="kicker">{door.title}</p>
        <h1>Sign in</h1>
        <p className="lede">Enter the username and password for this account.</p>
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
