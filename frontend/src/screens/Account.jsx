import { useState } from "react";
import { api } from "../api";

export default function Account({ person, onPerson }) {
  const [current, setCurrent] = useState("");
  const [password, setPassword] = useState("");
  const [phone, setPhone] = useState(person.phone || "");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function save(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    const body = { phone };
    if (password.trim()) {
      body.current_password = current;
      body.password = password;
    }
    try {
      const updated = await api("/api/me", { method: "PATCH", json: body });
      onPerson?.(updated);
      setCurrent("");
      setPassword("");
      setPhone(updated.phone || "");
      setNotice(password.trim() ? "Password and WhatsApp number saved." : "WhatsApp number saved.");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="stack" onSubmit={save}>
      <div>
        <p className="kicker">This sign-in</p>
        <h1>Account</h1>
        <p className="lede">Change the password for {person.username}, and the WhatsApp number that receives this desk’s messages. Students use the number on their own account.</p>
      </div>
      {error ? <p className="bad">{error}</p> : null}
      {notice ? <p>{notice}</p> : null}
      <div className="panel stack">
        <label className="field">
          <span>Current password</span>
          <input type="password" autoComplete="current-password" value={current} onChange={(event) => setCurrent(event.target.value)} />
        </label>
        <label className="field">
          <span>New password</span>
          <input type="password" autoComplete="new-password" value={password} placeholder="Leave blank to keep the current password" onChange={(event) => setPassword(event.target.value)} />
        </label>
        <label className="field">
          <span>WhatsApp number</span>
          <input value={phone} placeholder="27821234567" onChange={(event) => setPhone(event.target.value)} />
        </label>
        <button className="primary" type="submit" disabled={busy}>{busy ? "Saving…" : "Save account"}</button>
      </div>
    </form>
  );
}
