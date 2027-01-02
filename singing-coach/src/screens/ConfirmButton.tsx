import { useState } from "react";

/** A button for something that can't be undone: it asks first. */
export function ConfirmButton({ children, question, action = "Delete", onConfirm }: { children: string; question: string; action?: string; onConfirm(): void }) {
  const [asking, setAsking] = useState(false);
  if (!asking) return <button className="quiet delete" onClick={() => setAsking(true)}>{children}</button>;
  return (
    <div className="confirm" role="group" aria-label={question}>
      <p>{question}</p>
      <div className="buttons">
        <button className="main" onClick={onConfirm}>{action}</button>
        <button autoFocus onClick={() => setAsking(false)}>Keep</button>
      </div>
    </div>
  );
}
