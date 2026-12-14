import { useEffect, useState } from "react";
import { api } from "./api";
import Gate from "./screens/Gate";
import Dashboard from "./Dashboard";

export default function App() {
  const [person, setPerson] = useState(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    sessionStorage.removeItem("person");
    const token = sessionStorage.getItem("token");
    if (!token) {
      setReady(true);
      return;
    }
    api("/api/me")
      .then(setPerson)
      .catch(() => sessionStorage.removeItem("token"))
      .finally(() => setReady(true));
  }, []);

  function enter(session) {
    sessionStorage.setItem("token", session.token);
    setPerson(session.person);
  }

  function leave() {
    api("/api/session", { method: "DELETE" }).catch(() => {});
    sessionStorage.removeItem("token");
    setPerson(null);
  }

  if (!ready) return <p className="boot">Loading the desk…</p>;
  if (!person) return <Gate onEnter={enter} />;
  return <Dashboard person={person} onLeave={leave} onPerson={setPerson} />;
}
