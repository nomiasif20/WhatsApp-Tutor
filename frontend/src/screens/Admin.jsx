import { useEffect, useState } from "react";
import { api } from "../api";

const ROLES = [
  { id: "student", label: "Student" },
  { id: "teacher", label: "Teacher" },
  { id: "parent", label: "Parent" },
  { id: "admin", label: "Administrator" },
];

export default function Admin({ person, section = "users" }) {
  return section === "users" ? <Users actorId={person.id} /> : <WhatsAppLine />;
}

function Users({ actorId }) {
  const [users, setUsers] = useState(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [selected, setSelected] = useState(null);

  function load() {
    return api("/api/admin/users").then((data) => setUsers(data.users));
  }

  useEffect(() => {
    load().catch((err) => setError(err.message));
  }, []);

  const parents = (users || []).filter((user) => user.role === "parent" && user.active);

  return (
    <div className="stack">
      <div>
        <p className="kicker">School</p>
        <h1>Accounts</h1>
        <p className="lede">Each person gets one role and one sign-in. A student also needs a grade, a parent, and a WhatsApp number so questions from the phone reach this desk.</p>
      </div>
      {error ? <p className="bad">{error}</p> : null}
      {notice ? <p>{notice}</p> : null}
      <div className="split">
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Name</th>
                <th>Username</th>
                <th>Role</th>
                <th>Detail</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {(users || []).map((user) => (
                <tr key={user.id} className="button" onClick={() => { setSelected(user); setNotice(""); }}>
                  <td><strong>{user.name}</strong></td>
                  <td>{user.username}</td>
                  <td>{labelFor(user.role)}</td>
                  <td>{detailFor(user)}</td>
                  <td>{user.active ? "Active" : "Inactive"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!users ? <p>Loading accounts…</p> : null}
        </div>
        <CreateAccount parents={parents} onCreated={async (user) => {
          setNotice(`${user.name} can sign in as ${user.username}.`);
          setError("");
          await load();
        }} onError={setError} />
      </div>
      {selected ? (
        <EditAccount
          user={selected}
          parents={parents}
          isSelf={selected.id === actorId}
          onSaved={async (updated) => {
            setNotice(`${updated.name} was updated.`);
            setSelected(updated);
            await load();
          }}
          onError={setError}
          onClose={() => setSelected(null)}
        />
      ) : null}
    </div>
  );
}

function CreateAccount({ parents, onCreated, onError }) {
  const [form, setForm] = useState({
    name: "",
    username: "",
    password: "",
    role: "student",
    grade: "8",
    parent_id: "",
    phone: "",
  });
  const [busy, setBusy] = useState(false);

  function set(field, value) {
    setForm((current) => ({ ...current, [field]: value }));
  }

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    onError("");
    try {
      const created = await api("/api/admin/users", {
        method: "POST",
        json: {
          ...form,
          grade: form.role === "student" ? Number(form.grade) : null,
          parent_id: form.role === "student" ? form.parent_id : "",
          phone: form.role === "student" ? form.phone : "",
        },
      });
      setForm({ name: "", username: "", password: "", role: form.role, grade: form.grade, parent_id: "", phone: "" });
      await onCreated(created);
    } catch (err) {
      onError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="panel" onSubmit={submit}>
      <h2>New account</h2>
      <label className="field">
        <span>Full name</span>
        <input value={form.name} onChange={(event) => set("name", event.target.value)} required />
      </label>
      <label className="field">
        <span>Username</span>
        <input value={form.username} autoComplete="off" onChange={(event) => set("username", event.target.value)} required />
      </label>
      <label className="field">
        <span>Password</span>
        <input type="password" autoComplete="new-password" value={form.password} onChange={(event) => set("password", event.target.value)} required />
      </label>
      <label className="field">
        <span>Role</span>
        <select value={form.role} onChange={(event) => set("role", event.target.value)}>
          {ROLES.map((role) => <option key={role.id} value={role.id}>{role.label}</option>)}
        </select>
      </label>
      {form.role === "student" ? (
        <>
          <label className="field">
            <span>Grade</span>
            <select value={form.grade} onChange={(event) => set("grade", event.target.value)}>
              <option value="7">Grade 7</option>
              <option value="8">Grade 8</option>
              <option value="9">Grade 9</option>
            </select>
          </label>
          <label className="field">
            <span>Parent</span>
            <select value={form.parent_id} onChange={(event) => set("parent_id", event.target.value)}>
              <option value="">No parent linked yet</option>
              {parents.map((parent) => <option key={parent.id} value={parent.id}>{parent.name}</option>)}
            </select>
          </label>
          <label className="field">
            <span>WhatsApp number</span>
            <input value={form.phone} placeholder="27821234567" onChange={(event) => set("phone", event.target.value)} />
          </label>
        </>
      ) : null}
      <button className="primary" disabled={busy}>Create account</button>
    </form>
  );
}

function EditAccount({ user, parents, isSelf, onSaved, onError, onClose }) {
  const [name, setName] = useState(user.name);
  const [grade, setGrade] = useState(String(user.grade || 8));
  const [parentId, setParentId] = useState(user.parent_id || "");
  const [password, setPassword] = useState("");
  const [phone, setPhone] = useState(user.phone || "");
  const [active, setActive] = useState(Boolean(user.active));
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setName(user.name);
    setGrade(String(user.grade || 8));
    setParentId(user.parent_id || "");
    setPassword("");
    setPhone(user.phone || "");
    setActive(Boolean(user.active));
  }, [user]);

  async function save(event) {
    event.preventDefault();
    setBusy(true);
    onError("");
    try {
      const updated = await api(`/api/admin/users/${user.id}`, {
        method: "PATCH",
        json: {
          name,
          active,
          password,
          grade: user.role === "student" ? Number(grade) : null,
          parent_id: user.role === "student" ? parentId : "",
          clear_parent: user.role === "student" && !parentId,
          phone: user.role === "student" ? phone : "",
        },
      });
      await onSaved(updated);
    } catch (err) {
      onError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="panel" onSubmit={save}>
      <div className="row">
        <h2>{user.name}</h2>
        <button className="quiet" type="button" onClick={onClose}>Close</button>
      </div>
      <p className="meta">{labelFor(user.role)} · {user.username}</p>
      <label className="field">
        <span>Full name</span>
        <input value={name} onChange={(event) => setName(event.target.value)} required />
      </label>
      {user.role === "student" ? (
        <>
          <label className="field">
            <span>Grade</span>
            <select value={grade} onChange={(event) => setGrade(event.target.value)}>
              <option value="7">Grade 7</option>
              <option value="8">Grade 8</option>
              <option value="9">Grade 9</option>
            </select>
          </label>
          <label className="field">
            <span>Parent</span>
            <select value={parentId} onChange={(event) => setParentId(event.target.value)}>
              <option value="">No parent linked</option>
              {parents.map((parent) => <option key={parent.id} value={parent.id}>{parent.name}</option>)}
            </select>
          </label>
          <label className="field">
            <span>WhatsApp number</span>
            <input value={phone} placeholder="27821234567" onChange={(event) => setPhone(event.target.value)} />
          </label>
        </>
      ) : null}
      <label className="field">
        <span>New password</span>
        <input type="password" autoComplete="new-password" value={password} placeholder="Leave blank to keep the current password" onChange={(event) => setPassword(event.target.value)} />
      </label>
      <label className="check">
        <input type="checkbox" checked={active} disabled={isSelf} onChange={(event) => setActive(event.target.checked)} />
        <span>{isSelf ? "This is the account you are using" : "Account is active"}</span>
      </label>
      <button className="primary" disabled={busy}>{busy ? "Saving…" : "Save changes"}</button>
    </form>
  );
}

function labelFor(role) {
  return ROLES.find((item) => item.id === role)?.label || role;
}

function detailFor(user) {
  if (user.role !== "student") return "—";
  const bits = [`Grade ${user.grade}`];
  if (user.parent_name) bits.push(user.parent_name);
  if (user.phone) bits.push(`+${user.phone}`);
  return bits.join(" · ");
}

function WhatsAppLine() {
  const [form, setForm] = useState(null);
  const [token, setToken] = useState("");
  const [secret, setSecret] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api("/api/admin/whatsapp").then(setForm).catch((err) => setError(err.message));
  }, []);

  async function save(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const saved = await api("/api/admin/whatsapp", {
        method: "PUT",
        json: {
          phone_number_id: form.phone_number_id,
          verify_token: form.verify_token,
          token,
          app_secret: secret,
        },
      });
      setForm(saved);
      setToken("");
      setSecret("");
      setNotice(saved.token_set && saved.phone_number_id ? "The WhatsApp line is ready." : "The details were saved.");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  if (!form) return error ? <p className="bad">{error}</p> : <p>Loading the WhatsApp line…</p>;
  const ready = form.token_set && form.phone_number_id;
  return (
    <div className="stack">
      <div>
        <p className="kicker">Chat and questions</p>
        <h1>WhatsApp</h1>
        <p className="lede">
          A student messages the school number. The desk matches the phone to their account and uses the same tutor as the desk chat.
          A mathematics question gets the answer and the steps. A greeting stays a short conversation. The reply is saved here and sent back on WhatsApp.
        </p>
      </div>
      <div className="role-jobs">
        <article className={`role-job ${ready ? "mint" : "sand"}`}>
          <strong>{ready ? "Line is ready" : "Line is not connected"}</strong>
          <span>{ready ? "Replies can go back to the student's phone." : "Add the phone number ID and the access token from the WhatsApp business account."}</span>
        </article>
        <article className="role-job sky">
          <strong>Same questions as the desk</strong>
          <span>15% of 240 is answered as 36. “Hello” stays a short chat. Paper, hint, and submit work in the same thread.</span>
        </article>
        <article className="role-job lilac">
          <strong>A public address</strong>
          <span>Meta calls the webhook on a public https address. This computer can answer on the desk before that address exists.</span>
        </article>
      </div>
      {error ? <p className="bad">{error}</p> : null}
      {notice ? <p>{notice}</p> : null}
      <PhoneList />
      <form className="panel stack" onSubmit={save}>
        <label className="field">
          <span>Phone number ID</span>
          <input value={form.phone_number_id} onChange={(event) => setForm({ ...form, phone_number_id: event.target.value })} />
        </label>
        <label className="field">
          <span>Access token</span>
          <input type="password" autoComplete="new-password" value={token} placeholder={form.token_set ? "Saved. Enter a new token to replace it." : "Permanent token from the business account"} onChange={(event) => setToken(event.target.value)} />
        </label>
        <label className="field">
          <span>App secret</span>
          <input type="password" autoComplete="new-password" value={secret} placeholder={form.secret_set ? "Saved. Enter a new secret to replace it." : "Used to check that messages come from WhatsApp"} onChange={(event) => setSecret(event.target.value)} />
        </label>
        <label className="field">
          <span>Verify token</span>
          <input value={form.verify_token} onChange={(event) => setForm({ ...form, verify_token: event.target.value })} />
        </label>
        <p className="meta">Webhook path: {form.webhook_path}. Meta needs this on a public https address. This desk is also available at {window.location.origin}{form.webhook_path}.</p>
        <button className="primary" disabled={busy}>{busy ? "Saving…" : "Save line"}</button>
      </form>
      <GrokKey />
    </div>
  );
}

function PhoneList() {
  const [students, setStudents] = useState(null);

  useEffect(() => {
    api("/api/admin/users")
      .then((data) => setStudents((data.users || []).filter((user) => user.role === "student" && user.active)))
      .catch(() => setStudents([]));
  }, []);

  if (!students) return null;
  return (
    <section className="panel">
      <h2>Who can message</h2>
      <p>A WhatsApp number on the student account is how a phone message finds the right chat.</p>
      {students.map((student) => (
        <p key={student.id}><strong>{student.name}</strong> · Grade {student.grade} · {student.phone ? "Number saved" : "No number yet"}</p>
      ))}
    </section>
  );
}

function GrokKey() {
  const [ready, setReady] = useState(false);
  const [key, setKey] = useState("");
  const [gemini, setGemini] = useState("");
  const [saved, setSaved] = useState(false);
  const [geminiSaved, setGeminiSaved] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api("/api/admin/grok").then((data) => {
      setSaved(Boolean(data.key_set));
      setGeminiSaved(Boolean(data.gemini_key_set));
      setReady(true);
    }).catch((err) => setError(err.message));
  }, []);

  async function save(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const data = await api("/api/admin/grok", { method: "PUT", json: { api_key: key, gemini_api_key: gemini } });
      setSaved(Boolean(data.key_set));
      setGeminiSaved(Boolean(data.gemini_key_set));
      setKey("");
      setGemini("");
      setNotice(data.gemini_key_set ? "Conversation uses Gemini." : "Gemini is not saved yet. Chat can still use the backup key.");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  if (!ready) return error ? <p className="bad">{error}</p> : null;
  return (
    <form className="panel stack" onSubmit={save}>
      <h2>Conversation</h2>
      <p className="lede">Gemini writes the short chat, such as a greeting. A calculation, a percent, or a term-paper command is still answered from the mathematics curriculum.</p>
      {error ? <p className="bad">{error}</p> : null}
      {notice ? <p>{notice}</p> : null}
      <p>{geminiSaved ? "A Gemini key is saved. Conversation uses Gemini." : "Add a Gemini key before conversational replies use Gemini."}</p>
      <label className="field">
        <span>Gemini API key</span>
        <input type="password" autoComplete="new-password" value={gemini} placeholder={geminiSaved ? "Saved. Enter a new key to replace it." : "Key from Google AI Studio"} onChange={(event) => setGemini(event.target.value)} />
      </label>
      <label className="field">
        <span>Backup key</span>
        <input type="password" autoComplete="new-password" value={key} placeholder={saved ? "A backup key is saved." : "Optional Groq or xAI key"} onChange={(event) => setKey(event.target.value)} />
      </label>
      <button className="primary" disabled={busy || (!key.trim() && !gemini.trim())}>{busy ? "Saving…" : "Save keys"}</button>
    </form>
  );
}
