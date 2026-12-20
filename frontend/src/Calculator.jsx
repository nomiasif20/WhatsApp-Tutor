import { useState } from "react";
import {
  backspace,
  evaluate,
  pretty,
  pushAns,
  pushConst,
  pushDigit,
  pushDot,
  pushFn,
  pushOp,
  pushParen,
  pushPi,
  pushPost,
  pushTimes10,
  show,
  toggleSign,
} from "./calcMath.js";

const SCIENCE = [
  [
    { label: "x⁻¹", shift: "x!", action: "post", name: "inv", shiftAction: "post", shiftName: "fact", tone: "fn" },
    { label: "nCr", shift: "nPr", action: "op", op: "ncr", shiftAction: "op", shiftOp: "npr", tone: "fn" },
    { label: "x³", shift: "³√", action: "post", name: "cube", shiftAction: "fn", shiftName: "cbrt", tone: "fn" },
    { label: "ab/c", shift: "d/c", action: "op", op: "frac", tone: "fn" },
    { label: "√", shift: "∛", action: "fn", name: "sqrt", shiftAction: "fn", shiftName: "cbrt", tone: "fn" },
    { label: "x²", shift: "√", action: "post", name: "square", shiftAction: "fn", shiftName: "sqrt", tone: "fn" },
  ],
  [
    { label: "^", shift: "ˣ√", action: "op", op: "^", tone: "fn" },
    { label: "log", shift: "10ˣ", action: "fn", name: "log", shiftAction: "fn", shiftName: "exp10", tone: "fn" },
    { label: "ln", shift: "eˣ", action: "fn", name: "ln", shiftAction: "fn", shiftName: "expE", tone: "fn" },
    { label: "(−)", shift: "Abs", action: "sign", shiftAction: "fn", shiftName: "abs", tone: "fn" },
    { label: "hyp", shift: "", action: "hyp", tone: "fn" },
    { label: "sin", shift: "sin⁻¹", action: "fn", name: "sin", shiftAction: "fn", shiftName: "asin", tone: "fn" },
  ],
  [
    { label: "cos", shift: "cos⁻¹", action: "fn", name: "cos", shiftAction: "fn", shiftName: "acos", tone: "fn" },
    { label: "tan", shift: "tan⁻¹", action: "fn", name: "tan", shiftAction: "fn", shiftName: "atan", tone: "fn" },
    { label: "RCL", shift: "STO", action: "rcl", tone: "fn" },
    { label: "(", shift: "%", action: "paren", open: true, shiftAction: "post", shiftName: "pct", tone: "fn" },
    { label: ")", shift: ",", action: "paren", open: false, tone: "fn" },
    { label: "S⇔D", shift: "", action: "sd", tone: "fn" },
  ],
  [
    { label: "M+", shift: "M−", action: "mplus", shiftAction: "mminus", tone: "fn" },
    { label: "π", shift: "e", action: "pi", shiftAction: "e", tone: "fn" },
    { label: "HCF", shift: "LCM", action: "op", op: "hcf", shiftAction: "op", shiftOp: "lcm", tone: "fn" },
    { label: "% of", shift: "", action: "op", op: "%of", tone: "fn" },
    { label: "DEL", shift: "INS", action: "back", tone: "del" },
    { label: "AC", shift: "OFF", action: "clear", tone: "ac" },
  ],
];

const PAD = [
  [
    { label: "7", action: "digit", digit: "7" },
    { label: "8", action: "digit", digit: "8" },
    { label: "9", action: "digit", digit: "9" },
    { label: "×", action: "op", op: "*", tone: "op" },
    { label: "÷", action: "op", op: "/", tone: "op" },
  ],
  [
    { label: "4", action: "digit", digit: "4" },
    { label: "5", action: "digit", digit: "5" },
    { label: "6", action: "digit", digit: "6" },
    { label: "+", action: "op", op: "+", tone: "op" },
    { label: "−", action: "op", op: "-", tone: "op" },
  ],
  [
    { label: "1", action: "digit", digit: "1" },
    { label: "2", action: "digit", digit: "2" },
    { label: "3", action: "digit", digit: "3" },
    { label: "Ans", shift: "%", action: "ans", tone: "fn" },
    { label: "=", action: "equals", tone: "equals" },
  ],
  [
    { label: "0", action: "digit", digit: "0" },
    { label: ".", action: "dot" },
    { label: "×10ˣ", shift: "π", action: "ten", shiftAction: "pi", tone: "fn" },
    { label: "π", action: "pi", tone: "fn" },
    { label: "=", action: "equals", tone: "equals" },
  ],
];

function keptNumber(value) {
  return [{ k: "n", v: show(value) }];
}

export default function Calculator({ stepNumber = 1, onWrite, onNumber }) {
  const [tokens, setTokens] = useState([]);
  const [fresh, setFresh] = useState(true);
  const [worked, setWorked] = useState("");
  const [shown, setShown] = useState("");
  const [number, setNumber] = useState(null);
  const [ans, setAns] = useState(0);
  const [memory, setMemory] = useState(0);
  const [shift, setShift] = useState(false);
  const [hyp, setHyp] = useState(false);
  const [error, setError] = useState("");

  function finish(source) {
    const result = evaluate(source);
    setWorked(result.sentence);
    setShown(result.shown);
    setNumber(result.value);
    setAns(result.value);
    setFresh(true);
    setError("");
    return result;
  }

  function apply(key) {
    const action = shift && key.shiftAction ? key.shiftAction : key.action;
    const name = shift && key.shiftName ? key.shiftName : key.name;
    const op = shift && key.shiftOp ? key.shiftOp : key.op;
    setShift(false);
    setError("");
    if (action === "shift") {
      setShift((current) => !current);
      return;
    }
    if (action === "hyp") {
      setHyp((current) => !current);
      return;
    }
    if (action === "clear") {
      setTokens([]);
      setFresh(true);
      setWorked("");
      setShown("");
      setNumber(null);
      setHyp(false);
      return;
    }
    if (action === "back") {
      setTokens(backspace(worked ? [] : tokens));
      setFresh(false);
      setWorked("");
      return;
    }
    if (action === "digit") {
      const next = pushDigit(worked ? [] : tokens, key.digit, fresh || Boolean(worked));
      setTokens(next.tokens);
      setFresh(next.fresh);
      setWorked("");
      return;
    }
    if (action === "dot") {
      const next = pushDot(worked ? [] : tokens, fresh || Boolean(worked));
      setTokens(next.tokens);
      setFresh(next.fresh);
      setWorked("");
      return;
    }
    if (action === "op") {
      const base = worked && number !== null ? keptNumber(number) : tokens;
      setTokens(pushOp(base, op));
      setFresh(true);
      setWorked("");
      return;
    }
    if (action === "fn") {
      let use = name;
      if (hyp && (name === "sin" || name === "cos" || name === "tan")) use = `${name}h`;
      setHyp(false);
      setTokens(pushFn(worked ? [] : tokens, use));
      setFresh(true);
      setWorked("");
      return;
    }
    if (action === "post") {
      const base = worked && number !== null ? keptNumber(number) : tokens;
      setTokens(pushPost(base, name));
      setFresh(true);
      setWorked("");
      return;
    }
    if (action === "paren") {
      setTokens(pushParen(worked ? [] : tokens, key.open));
      setFresh(true);
      setWorked("");
      return;
    }
    if (action === "pi") {
      setTokens(pushPi(worked ? [] : tokens));
      setFresh(true);
      setWorked("");
      return;
    }
    if (action === "e") {
      setTokens(pushConst(worked ? [] : tokens, "e"));
      setFresh(true);
      setWorked("");
      return;
    }
    if (action === "ans") {
      setTokens(pushAns(worked ? [] : tokens, ans));
      setFresh(true);
      setWorked("");
      return;
    }
    if (action === "ten") {
      const base = worked && number !== null ? keptNumber(number) : tokens;
      setTokens(pushTimes10(base));
      setFresh(true);
      setWorked("");
      return;
    }
    if (action === "sign") {
      setTokens(toggleSign(worked && number !== null ? keptNumber(number) : tokens));
      setWorked("");
      return;
    }
    if (action === "rcl") {
      setTokens(pushAns(worked ? [] : tokens, memory));
      setFresh(true);
      setWorked("");
      return;
    }
    if (action === "mplus" || action === "mminus") {
      try {
        const value = worked && number !== null ? number : finish(tokens).value;
        setMemory((current) => (action === "mplus" ? current + value : current - value));
      } catch (err) {
        setError(err.message);
      }
      return;
    }
    if (action === "sd") {
      try {
        const result = number !== null && worked ? { value: number, shown, pretty: worked.split(" = ")[0] } : evaluate(tokens);
        setWorked(`${result.pretty} = ${result.shown}`);
        setShown(result.shown);
        setNumber(result.value);
        setFresh(true);
      } catch (err) {
        setError(err.message);
      }
      return;
    }
    if (action === "equals") {
      try {
        finish(tokens);
      } catch (err) {
        setError(err.message);
      }
    }
  }

  function writeStep() {
    try {
      const sentence = worked || finish(tokens).sentence;
      onWrite?.(sentence);
    } catch (err) {
      setError(err.message);
    }
  }

  function putNumber() {
    try {
      const value = worked ? shown : finish(tokens).shown;
      onNumber?.(value);
    } catch (err) {
      setError(err.message);
    }
  }

  const typing = tokens.length ? pretty(tokens) : "";
  let entry = "";
  for (let index = tokens.length - 1; index >= 0; index -= 1) {
    if (tokens[index].k === "n") {
      entry = tokens[index].v;
      break;
    }
    if (tokens[index].k === "pi") {
      entry = "π";
      break;
    }
  }

  function Key({ item }) {
    return (
      <button
        className={`${item.tone || ""} ${shift && item.shift ? "armed" : ""}`}
        type="button"
        onClick={() => apply(item)}
      >
        {item.shift ? <small>{item.shift}</small> : <small>&nbsp;</small>}
        <span>{item.label}</span>
      </button>
    );
  }

  return (
    <aside className="calc casio">
      <header className="casio-brand">
        <strong>CASIO</strong>
        <span>fx-82ZA PLUS</span>
      </header>
      <p className="casio-note">Non-programmable scientific calculator for CAPS and IEB. Degrees.</p>
      <div className="calc-screen casio-screen">
        <p className="casio-ind">
          {shift ? "S " : ""}
          {hyp ? "hyp " : ""}
          D {memory ? "M" : ""}
        </p>
        <p className="expr">{worked || typing || "0"}</p>
        <p className={error ? "value bad" : "value"}>{error || (worked ? shown : entry || "0")}</p>
      </div>
      <div className="casio-top">
        <button className={shift ? "shift on" : "shift"} type="button" onClick={() => apply({ action: "shift" })}>
          <small>&nbsp;</small>
          <span>SHIFT</span>
        </button>
        <button className="alpha" type="button">
          <small>&nbsp;</small>
          <span>ALPHA</span>
        </button>
        <button className="fn" type="button">
          <small>SETUP</small>
          <span>MODE</span>
        </button>
        <button className="fn" type="button" onClick={() => apply({ action: "clear" })}>
          <small>&nbsp;</small>
          <span>ON</span>
        </button>
      </div>
      <div className="casio-science">
        {SCIENCE.flat().map((item) => <Key key={item.label} item={item} />)}
      </div>
      <div className="casio-pad">
        {PAD.flat().map((item, index) => <Key key={`${item.label}-${index}`} item={item} />)}
      </div>
      <div className="calc-actions">
        <button className="primary" type="button" onClick={writeStep}>Write step {stepNumber}</button>
        <button className="quiet" type="button" onClick={putNumber}>Put the number in step {stepNumber}</button>
      </div>
    </aside>
  );
}
