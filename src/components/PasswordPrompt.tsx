import { useState } from "react";
import { useApp } from "../state/store";
import { Dialog } from "./Dialog";

export function PasswordPrompt() {
  const prompt = useApp((s) => s.passwordPrompt);
  const [password, setPassword] = useState("");

  if (!prompt) return null;
  const submit = () => prompt.resolve(password);
  const cancel = () => prompt.resolve(null);

  return (
    <Dialog
      title="Password required"
      subtitle={`${prompt.name} is encrypted. Enter its password to open it.`}
      size="narrow"
      onClose={cancel}
      footer={
        <>
          <button className="btn" onClick={cancel}>
            Cancel
          </button>
          <button className="btn primary" disabled={!password} onClick={submit}>
            Unlock
          </button>
        </>
      }
    >
      <label className="field-label">
        Password
        <input
          type="password"
          autoFocus
          value={password}
          autoComplete="off"
          onChange={(e) => setPassword(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && password) submit();
          }}
        />
      </label>
    </Dialog>
  );
}
