import { useEffect, useState } from "react";

function fromSteps(steps) {
  return steps.map((step) => {
    const text = String(step || "").trim();
    return { title: text.replace(/\.$/, ""), explain: "", sample: "", working: "", answer: "" };
  });
}

export default function TopicGuide({ topic, steps = [], guides = [], mistakes = [], example, onReady, startHeading = "" }) {
  const points = guides.length ? guides : fromSteps(steps);
  const startIndex = Math.max(0, points.findIndex((item) => item.title === startHeading));
  const [part, setPart] = useState("ideas");
  const [point, setPoint] = useState(startIndex);
  const [seen, setSeen] = useState(() => new Set(points.length ? [startIndex] : []));
  const [work, setWork] = useState(0);
  const [answer, setAnswer] = useState(false);
  const working = example?.steps || [];

  useEffect(() => {
    const next = Math.max(0, points.findIndex((item) => item.title === startHeading));
    setPart("ideas");
    setPoint(next);
    setSeen(new Set(points.length ? [next] : []));
    setWork(0);
    setAnswer(false);
  }, [topic?.id, startHeading]);

  useEffect(() => {
    if (points.length && seen.size >= points.length && answer) onReady?.();
  }, [seen, answer, points.length, onReady]);

  function openPoint(index) {
    setPoint(index);
    setSeen((current) => {
      const next = new Set(current);
      next.add(index);
      return next;
    });
  }

  return (
    <div className="guide">
      <div className="path-tabs" role="tablist" aria-label={`${topic?.name || "Topic"} lesson`}>
        <button className={part === "ideas" ? "primary" : "quiet"} type="button" onClick={() => setPart("ideas")}>How it works</button>
        <button className={part === "example" ? "primary" : "quiet"} type="button" onClick={() => setPart("example")}>A full question</button>
        <button className={part === "watch" ? "primary" : "quiet"} type="button" onClick={() => setPart("watch")}>Common mistakes</button>
      </div>
      {part === "ideas" ? (
        <div className="guide-points">
          {points.map((item, index) => {
            const open = point === index;
            return (
              <article key={`${item.title}-${index}`} className={open ? "guide-point on" : "guide-point"}>
                <button type="button" onClick={() => openPoint(index)}>
                  <small>Idea {index + 1} of {points.length}{seen.has(index) ? " · read" : ""}</small>
                  <strong>{item.title}</strong>
                </button>
                {open ? (
                  <div className="guide-detail">
                    {item.explain ? <p className="guide-body">{item.explain}</p> : null}
                    {item.sample ? (
                      <div className="guide-sample">
                        <p className="kicker">Example for this idea</p>
                        <p className="prompt">{item.sample}</p>
                        {item.working ? <p>{item.working}</p> : null}
                        {item.answer ? <p className="final"><span>Answer</span> {item.answer}</p> : null}
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </article>
            );
          })}
        </div>
      ) : null}
      {part === "example" && example ? (
        <section className="guide-example">
          <h3>A full question</h3>
          <p className="meta">This uses the ideas above in one question.</p>
          <p className="prompt">{example.prompt}</p>
          {work > 0 ? (
            <ol className="steps">
              {working.slice(0, work).map((step) => <li key={step}>{step}</li>)}
            </ol>
          ) : null}
          {work < working.length ? (
            <button className="quiet" type="button" onClick={() => setWork(work + 1)}>
              {work === 0 ? "Show the working" : "Next line"}
            </button>
          ) : null}
          {work >= working.length && !answer ? (
            <button className="quiet" type="button" onClick={() => setAnswer(true)}>Show the answer</button>
          ) : null}
          {answer ? <p className="final"><span>Answer</span> {example.answer}</p> : null}
        </section>
      ) : null}
      {part === "watch" ? (
        <section>
          <h3>Common mistakes</h3>
          <ul className="guide-watch">
            {mistakes.map((item) => <li key={item}>{item}</li>)}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
