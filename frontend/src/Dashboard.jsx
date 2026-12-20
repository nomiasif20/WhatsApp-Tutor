import { useEffect, useMemo, useState } from "react";
import { api, setScope } from "./api";
import Student from "./screens/Student";
import Teacher from "./screens/Teacher";
import Parent from "./screens/Parent";
import Admin from "./screens/Admin";
import Account from "./screens/Account";

const WORKSPACES = [
  {
    id: "learn",
    label: "Learn",
    roles: ["student"],
    blurb: "Terms, topics, and the lesson for each heading.",
    sections: [
      { id: "learn", label: "Learn" },
    ],
  },
  {
    id: "desk",
    label: "Practice",
    roles: ["teacher", "student"],
    blurb: "One chat for the question, the steps, and one more try.",
    sections: [
      { id: "chat", label: "Ask", roles: ["student"] },
      { id: "chat", label: "Student chat", roles: ["teacher"] },
      { id: "exams", label: "Paper", roles: ["student"] },
      { id: "progress", label: "This week", roles: ["student"] },
    ],
  },
  {
    id: "class",
    label: "Class",
    roles: ["teacher"],
    blurb: "See who is stuck, then open that student's chat.",
    sections: [
      { id: "class", label: "Class" },
      { id: "curriculum", label: "Curriculum" },
      { id: "papers", label: "Papers" },
    ],
  },
  {
    id: "family",
    label: "Family",
    roles: ["parent"],
    blurb: "The week and the paper scores.",
    sections: [
      { id: "progress", label: "This week" },
      { id: "exams", label: "Scores" },
    ],
  },
  {
    id: "school",
    label: "School",
    roles: ["admin"],
    blurb: "Accounts and the phone line.",
    sections: [
      { id: "users", label: "Accounts" },
      { id: "whatsapp", label: "Phone line" },
    ],
  },
  {
    id: "account",
    label: "Account",
    roles: ["admin", "teacher", "student", "parent"],
    blurb: "Change the password and the WhatsApp number for this sign-in.",
    sections: [
      { id: "account", label: "Account" },
    ],
  },
];

const ROLE = { student: "Student", teacher: "Teacher", parent: "Parent", admin: "Administrator" };

export default function Dashboard({ person, onLeave, onPerson }) {
  const groups = useMemo(
    () => WORKSPACES.filter((item) => item.roles.includes(person.role)),
    [person.role],
  );
  const [workspace, setWorkspace] = useState("home");
  const [section, setSection] = useState(() => {
    const visible = (groups[0]?.sections || []).filter((item) => !item.roles || item.roles.includes(person.role));
    return visible[0]?.id || "ask";
  });
  const [columnOpen, setColumnOpen] = useState(() => {
    try {
      return localStorage.getItem("column-open") !== "0";
    } catch {
      return true;
    }
  });
  const [launch, setLaunch] = useState(null);
  const [studentId, setStudentId] = useState(person.role === "student" ? person.id : "");
  const [parentId, setParentId] = useState(person.role === "parent" ? person.id : "");
  const [students, setStudents] = useState([]);
  const [parents, setParents] = useState([]);
  const [rosterError, setRosterError] = useState("");

  useEffect(() => {
    let cancel = false;
    async function load() {
      try {
        if (person.role === "admin") {
          const data = await api("/api/admin/users");
          if (cancel) return;
          const rows = data.users || [];
          const nextStudents = rows.filter((user) => user.role === "student" && user.active);
          const nextParents = rows.filter((user) => user.role === "parent" && user.active);
          setStudents(nextStudents);
          setParents(nextParents);
          setStudentId((current) => current || nextStudents[0]?.id || "");
          setParentId((current) => current || nextParents[0]?.id || "");
        } else if (person.role === "teacher") {
          const data = await api("/api/class");
          if (cancel) return;
          const nextStudents = data.students || [];
          setStudents(nextStudents);
          setStudentId((current) => current || nextStudents[0]?.id || "");
        }
      } catch (err) {
        if (!cancel) setRosterError(err.message);
      }
    }
    load();
    return () => { cancel = true; };
  }, [person.role]);

  setScope({
    studentId: workspace === "desk" && person.role !== "student" ? studentId : "",
    parentId: workspace === "family" && person.role === "admin" ? parentId : "",
  });

  function openWorkspace(nextWorkspace, nextSection, target = null) {
    if (target?.studentId) setStudentId(target.studentId);
    const group = groups.find((item) => item.id === nextWorkspace);
    setWorkspace(nextWorkspace);
    setSection(nextSection || group?.sections[0]?.id || "");
    setLaunch(target);
  }

  function toggleColumn() {
    setColumnOpen((open) => {
      const next = !open;
      try { localStorage.setItem("column-open", next ? "1" : "0"); } catch { /* ignore */ }
      return next;
    });
  }

  const student = students.find((item) => item.id === studentId);
  const parent = parents.find((item) => item.id === parentId);
  const needsStudent = workspace === "desk" && person.role !== "student";
  const needsParent = workspace === "family" && person.role === "admin";

  const portal = PORTALS[person.role];

  return (
    <div className={`${portal ? `app ${portal.app}` : "app"}${columnOpen ? "" : " column-shut"}`}>
      <aside className="side">
        <div className="side-head">
          <div className="brand">
            <span className="role">{ROLE[person.role] || person.role}</span>
            <strong>{person.name}</strong>
            <span className="meta">{portal ? portal.meta : "Mathematics desk"}</span>
          </div>
          <button className="column-toggle" type="button" onClick={toggleColumn} aria-expanded={columnOpen} aria-label="Hide the menu" title="Hide the menu">
            <MenuIcon shut />
          </button>
        </div>
        <nav className="nav" aria-label="Dashboard">
          <button type="button" className={workspace === "home" ? "on" : ""} onClick={() => setWorkspace("home")}>
            Overview
          </button>
          {groups.map((group) => (
            <div className="nav-group" key={group.id}>
              {group.sections.length === 1 && group.sections[0].label === group.label ? (
                <button
                  type="button"
                  className={workspace === group.id ? "on" : ""}
                  onClick={() => openWorkspace(group.id, group.sections[0].id)}
                >
                  {group.label}
                </button>
              ) : (
                <>
                  <span className="nav-label">{group.label}</span>
                  {group.sections.filter((item) => !item.roles || item.roles.includes(person.role)).map((item) => (
                    <button
                      key={`${group.id}-${item.id}`}
                      type="button"
                      className={workspace === group.id && section === item.id ? "on" : ""}
                      onClick={() => openWorkspace(group.id, item.id)}
                    >
                      {item.label}
                    </button>
                  ))}
                </>
              )}
            </div>
          ))}
        </nav>
        <button className="text leave" type="button" onClick={onLeave}>Sign out</button>
      </aside>
      <div className="workspace">
        {!columnOpen ? (
          <button className="column-reopen" type="button" onClick={toggleColumn} aria-label="Show the menu" title="Show the menu">
            <MenuIcon />
          </button>
        ) : null}
        <main>
          {workspace === "home" ? (
            portal
              ? <RoleHome person={person} portal={portal} onOpen={openWorkspace} />
              : <Overview person={person} groups={groups} onOpen={openWorkspace} />
          ) : (
            <>
              {needsStudent ? (
                <PersonPicker
                  label="Student"
                  people={students}
                  value={studentId}
                  onChange={setStudentId}
                  empty="No active students yet. Add one under School, then Accounts."
                  error={rosterError}
                />
              ) : null}
              {needsParent ? (
                <PersonPicker
                  label="Parent"
                  people={parents}
                  value={parentId}
                  onChange={setParentId}
                  empty="No active parents yet. Add one under School, then Accounts."
                  error={rosterError}
                />
              ) : null}
              {needsStudent && student ? <p className="meta viewing">Viewing {student.name}{student.grade ? ` · Grade ${student.grade}` : ""}</p> : null}
              {needsParent && parent ? <p className="meta viewing">Viewing {parent.name}'s family</p> : null}
              {(workspace === "desk" || workspace === "learn") && (!needsStudent || studentId) ? (
                <Student
                  key={studentId || person.id}
                  section={workspace === "learn" ? "learn" : section}
                  launch={launch}
                  name={needsStudent && student ? student.name : person.name}
                  onLaunched={() => setLaunch(null)}
                  onFix={(prefill) => openWorkspace("desk", "chat", { prefill })}
                />
              ) : null}
              {workspace === "class" ? (
                <Teacher
                  section={section}
                  onOpenDesk={(chosen) => {
                    setStudentId(chosen.id);
                    openWorkspace("desk", "chat");
                  }}
                />
              ) : null}
              {workspace === "family" && (!needsParent || parentId) ? <Parent key={parentId || person.id} section={section} parentId={parentId} childId={launch?.studentId || ""} /> : null}
              {workspace === "school" ? <Admin person={person} section={section} /> : null}
              {workspace === "account" ? <Account person={person} onPerson={onPerson} /> : null}
            </>
          )}
        </main>
      </div>
    </div>
  );
}

function PersonPicker({ label, people, value, onChange, empty, error }) {
  return (
    <div className="picker">
      <label className="field">
        <span>{label}</span>
        <select value={value} onChange={(event) => onChange(event.target.value)} disabled={!people.length}>
          {people.length === 0 ? <option value="">None yet</option> : null}
          {people.map((person) => (
            <option key={person.id} value={person.id}>
              {person.name}{person.grade ? ` · Grade ${person.grade}` : ""}
            </option>
          ))}
        </select>
      </label>
      {error ? <p className="bad">{error}</p> : null}
      {!people.length && !error ? <p className="meta">{empty}</p> : null}
    </div>
  );
}

const PORTALS = {
  student: {
    app: "student-app",
    meta: "Practises for the mathematics exam",
    headline: "you practise for the mathematics exam",
    body: "Learn a topic with the AI teacher, then take the quiz. Ask is there when the question is not from the lesson. The term paper is the exam.",
    attention: "Keep practising",
    ready: "You are up to date for this week.",
    loading: "Loading your desk…",
    jobs: [
      { title: "Learn a topic", line: "Read how the topic works, ask the AI teacher, then take the quiz for that topic.", workspace: "learn", section: "learn", tone: "mint" },
      { title: "Ask a question", line: "One chat for the answer, the steps, and one practice question. Phone messages appear in the same thread.", workspace: "desk", section: "chat", tone: "coral" },
      { title: "Write the paper", line: "One question at a time, with space for the working. The marked script opens after you submit.", workspace: "desk", section: "exams", tone: "sand" },
      { title: "See this week", line: "Questions asked, accuracy, and the topic to practise next.", workspace: "desk", section: "progress", tone: "sky" },
    ],
  },
  teacher: {
    app: "teacher-app",
    meta: "Guides mathematics exam practice",
    headline: "you guide the exam practice",
    body: "Students ask in one chat and write the term paper. You open that chat when someone is stuck, and you read the marked paper.",
    attention: "Needs attention",
    ready: "Every student is up to date.",
    loading: "Loading the class…",
    jobs: [
      { title: "Open a student's chat", line: "The same thread as their phone. You step in when a paper is unfinished or a topic needs another try.", workspace: "desk", section: "chat", tone: "mint" },
      { title: "See who needs help", line: "Questions this week, a topic to revisit, and a paper that is still open.", workspace: "class", section: "class", tone: "sand" },
      { title: "Read a marked paper", line: "Method marks, the working, and the memorandum after a term paper is submitted.", workspace: "class", section: "papers", tone: "sky" },
    ],
  },
  admin: {
    app: "admin-app",
    meta: "Keeps exam practice ready for the school",
    headline: "you connect the accounts and the phone",
    body: "Students ask in one chat and write the paper. Parents see the week. Teachers open a chat when someone is stuck. You create those accounts and connect the phone line.",
    attention: "Needs attention",
    ready: "The class is up to date.",
    loading: "Loading the school…",
    jobs: [
      { title: "Create accounts", line: "Students, teachers, and parents each open their own coloured sign-in.", workspace: "school", section: "users", tone: "sky" },
      { title: "Connect the phone", line: "The phone uses the same chat. A question gets the answer and the steps. The reply returns to WhatsApp.", workspace: "school", section: "whatsapp", tone: "mint" },
      { title: "See who can message", line: "A student needs a WhatsApp number on their account before a phone message finds their chat.", workspace: "school", section: "whatsapp", tone: "sand" },
    ],
  },
  parent: {
    app: "parent-app",
    meta: "Follows the mathematics exam from home",
    headline: "you follow the exam from home",
    body: "Your child asks the chatbot on the desk or on WhatsApp and writes the term paper there. You see the weekly note, the topics, and the score. The wording of each question stays with your child.",
    attention: "What to watch",
    ready: "Nothing new is waiting this week.",
    loading: "Loading the family…",
    jobs: [
      { title: "Read this week", line: "Questions asked, the latest paper, and one topic to practise. Send that note on WhatsApp when a number is saved.", workspace: "family", section: "progress", tone: "lilac" },
      { title: "See the scores", line: "Each term paper is 50 marks. You see the score, not the questions.", workspace: "family", section: "exams", tone: "sand" },
      { title: "Add a WhatsApp number", line: "Save your number under Account so the weekly note can go to your phone.", workspace: "account", section: "account", tone: "sky" },
    ],
  },
};

function RoleHome({ person, portal, onOpen }) {
  const [home, setHome] = useState(null);
  const [error, setError] = useState("");
  const first = person.name.split(" ")[0];

  useEffect(() => {
    let cancel = false;
    api("/api/home")
      .then((data) => { if (!cancel) setHome(data); })
      .catch((err) => { if (!cancel) setError(err.message); });
    return () => { cancel = true; };
  }, [person.role, person.phone]);

  const next = home?.next;
  const moves = person.role === "student" ? home?.moves || [] : [];
  const people = home?.groups || [];

  function openTarget(target) {
    onOpen(target.workspace, target.section, {
      paperId: target.paper_id || "",
      concept: target.concept || "",
      studentId: target.student_id || "",
    });
  }

  if (person.role === "student") {
    return (
      <div className="stack student-home">
        <header className="day-hello">
          <p className="kicker">{person.grade ? `Grade ${person.grade}` : "Your grade"}</p>
          <h1>Overview</h1>
          <p>Choose a subject.</p>
        </header>
        {error ? <p className="bad">{error}</p> : null}
        <div className="subject-grid">
          <button className="subject-card" type="button" onClick={() => onOpen("learn", "learn")}>
            <span className="kicker">CAPS · IEB</span>
            <strong>Mathematics</strong>
            <span>Terms 1 to 4. Open a term, then a topic, then a heading.</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="stack">
      <section className="role-banner">
        <p className="kicker">Your role</p>
        <h1>{first}, {portal.headline}</h1>
        <p>{portal.body}</p>
      </section>
      {person.role === "student" && next ? (
        <button className="card continue-card" type="button" onClick={() => openTarget(next)}>
          <span className="kicker">Continue</span>
          <strong>{next.label}</strong>
          <span>{next.detail}</span>
          {next.total ? <ProgressMeter done={next.done} total={next.total} /> : null}
        </button>
      ) : null}
      <div className="role-jobs">
        {portal.jobs.map((job) => (
          <button key={job.title} className={`role-job ${job.tone}`} type="button" onClick={() => onOpen(job.workspace, job.section)}>
            <strong>{job.title}</strong>
            <span>{job.line}</span>
          </button>
        ))}
      </div>
      {error ? <p className="bad">{error}</p> : null}
      {next && person.role !== "student" ? (
        <button className="card next-card" type="button" onClick={() => openTarget(next)}>
          <span className="kicker">Next</span>
          <strong>{next.label}</strong>
          <span>{next.detail}</span>
        </button>
      ) : null}
      <div className="stats">
        {(home?.stats || placeholders()).map((item) => (
          item.section ? (
            <button key={item.label} className="stat" type="button" onClick={() => openTarget(item)}>
              <b>{item.value}</b>
              <span>{item.label}</span>
            </button>
          ) : (
            <div className="stat" key={item.label}>
              <b>{item.value}</b>
              <span>{item.label}</span>
            </div>
          )
        ))}
      </div>
      <section className="panel">
        <h2>{portal.attention}</h2>
        {moves.length ? (
          <div className="moves">
            {moves.map((item) => (
              <button key={item.title} className="move" type="button" onClick={() => openTarget(item)}>
                <strong>{item.title}</strong>
                <span>{item.detail}</span>
                {item.total ? <ProgressMeter done={item.done} total={item.total} /> : null}
              </button>
            ))}
          </div>
        ) : people.length ? (
          <div className="attention-people">
            {people.map((personRow) => (
              <article key={personRow.id} className="attention-person">
                <header>
                  <strong>{personRow.name}</strong>
                  <span>Grade {personRow.grade}</span>
                </header>
                {personRow.items.map((item) => (
                  <button key={`${personRow.id}-${item.title}`} className="move" type="button" onClick={() => openTarget(item)}>
                    <strong>{item.title}</strong>
                    <span>{item.detail}</span>
                    {item.total ? <ProgressMeter done={item.done} total={item.total} /> : null}
                  </button>
                ))}
              </article>
            ))}
          </div>
        ) : (
          <>
            {home && home.attention?.length === 0 ? <p>{portal.ready}</p> : null}
            {!home && !error ? <p>{portal.loading}</p> : null}
            {home?.attention?.map((item, index) => (
              <p key={`${item.name}-${index}`}><strong>{item.name}</strong> · {item.detail}</p>
            ))}
          </>
        )}
      </section>
    </div>
  );
}

function dayGreeting(name) {
  const hour = new Date().getHours();
  const part = hour < 12 ? "Morning" : hour < 17 ? "Afternoon" : "Evening";
  return `Good ${part}, ${name}`;
}

function longDate() {
  const date = new Date();
  const weekday = date.toLocaleDateString("en-ZA", { weekday: "long" });
  const month = date.toLocaleDateString("en-ZA", { month: "long" });
  return `${weekday}, ${month} ${date.getDate()}`;
}

function WeekStrip() {
  const today = new Date();
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate() - today.getDay());
  const labels = ["Su", "Mo", "Tu", "W", "Th", "Fr", "Sa"];
  return (
    <div className="week-strip" aria-label="This week">
      {labels.map((label, index) => {
        const date = new Date(start);
        date.setDate(start.getDate() + index);
        const on = date.toDateString() === today.toDateString();
        return (
          <div key={label} className={on ? "week-day on" : "week-day"} aria-current={on ? "date" : undefined}>
            <span>{label}</span>
            <strong>{date.getDate()}</strong>
          </div>
        );
      })}
    </div>
  );
}

function ProgressMeter({ done, total }) {
  const width = total && done ? Math.max(6, Math.min(100, Math.round((done / total) * 100))) : 0;
  return (
    <span className="track" aria-hidden="true">
      <span style={{ width: `${width}%` }} />
    </span>
  );
}

function Overview({ person, groups, onOpen }) {
  const [home, setHome] = useState(null);
  const [error, setError] = useState("");
  const first = person.name.split(" ")[0];

  useEffect(() => {
    let cancel = false;
    api("/api/home")
      .then((data) => { if (!cancel) setHome(data); })
      .catch((err) => { if (!cancel) setError(err.message); });
    return () => { cancel = true; };
  }, [person.role, person.phone]);

  const next = home?.next;

  return (
    <div className="stack">
      <div>
        <p className="kicker">{ROLE[person.role]}</p>
        <h1>{first}</h1>
        <p className="lede">Start with the next step. The list under it is what needs attention.</p>
      </div>
      {error ? <p className="bad">{error}</p> : null}
      {next ? (
        <button className="card next-card" type="button" onClick={() => onOpen(next.workspace, next.section)}>
          <span className="kicker">Next</span>
          <strong>{next.label}</strong>
          <span>{next.detail}</span>
        </button>
      ) : null}
      <div className="stats">
        {(home?.stats || placeholders()).map((item) => (
          <div className="stat" key={item.label}>
            <b>{item.value}</b>
            <span>{item.label}</span>
          </div>
        ))}
      </div>
      <section className="panel">
        <h2>Needs attention</h2>
        {home && home.attention?.length === 0 ? <p>Nothing is waiting.</p> : null}
        {!home && !error ? <p>Loading the desk…</p> : null}
        {home?.attention?.map((item, index) => (
          <p key={`${item.name}-${index}`}><strong>{item.name}</strong> · {item.detail}</p>
        ))}
      </section>
      <div className="home-grid">
        {groups.filter((group) => group.id !== "account").map((group) => (
          <button key={group.id} className="card" type="button" onClick={() => onOpen(group.id)}>
            <strong>{group.label}</strong>
            <span>{group.blurb}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function placeholders() {
  return [
    { value: "…", label: "Loading" },
    { value: "…", label: "This week" },
    { value: "…", label: "Status" },
  ];
}

function MenuIcon({ shut = false }) {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
      {shut ? (
        <path fill="currentColor" d="M4 7h16v2H4V7Zm0 4h10v2H4v-2Zm0 4h16v2H4v-2Zm13.3-5.3 1.4 1.4L16.8 12l1.9 1.9-1.4 1.4L14 12l3.3-3.3Z" />
      ) : (
        <path fill="currentColor" d="M4 7h16v2H4V7Zm0 4h16v2H4v-2Zm0 4h16v2H4v-2Z" />
      )}
    </svg>
  );
}
