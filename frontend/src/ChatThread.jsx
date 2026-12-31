import { useEffect, useRef, useState } from "react";
import { FileText, Paperclip, SendHorizontal } from "lucide-react";
import { FILE_TYPES, fileSize } from "./supportChat.js";
import "./support.css";

const time = new Intl.DateTimeFormat("en-US", { timeStyle: "short" });

function ChatFile({ file, onLoad }) {
  const url = `/api/support/files/${file.id}`;
  if (file.mediaType.startsWith("image/")) {
    return <a href={url} target="_blank" rel="noreferrer"><img src={url} alt={file.name} onLoad={onLoad} /></a>;
  }
  if (file.mediaType.startsWith("video/")) return <video src={url} controls preload="metadata" aria-label={file.name} />;
  return (
    <a className="chat-file" href={url} download={file.name}>
      <FileText size={18} aria-hidden="true" /><span>{file.name}<small>{fileSize(file.size)}</small></span>
    </a>
  );
}

// The conversation and the message box, shared by the customer's window and the agent's screen.
// `names` gives each sender's label; messages from `self` are on the right.
export default function ChatThread({ messages, self, names, intro, footer, closed, placeholder, onSend, onSendFile, inputRef, paused = false }) {
  const [text, setText] = useState("");
  const sending = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const log = useRef(null);
  const picker = useRef(null);
  const ownInput = useRef(null);
  const input = inputRef ?? ownInput;
  const lastId = messages.at(-1)?.id;

  const scrollDown = () => { log.current.scrollTop = log.current.scrollHeight; };
  useEffect(scrollDown, [lastId, pending]);

  async function submit(send) {
    if (paused || sending.current) return false;
    sending.current = true;
    setPending(true);
    setError("");
    try {
      await send();
      return true;
    } catch (failure) {
      setError(failure.message);
      return false;
    } finally {
      sending.current = false;
      setPending(false);
      input.current?.focus();
    }
  }

  async function sendTyped(event) {
    event?.preventDefault();
    const body = text.trim();
    // The text stays in the box until the server has it.
    if (body && await submit(() => onSend(body))) setText((draft) => draft === text ? "" : draft);
  }

  function sendPicked(event) {
    const [file] = event.target.files;
    event.target.value = "";
    if (file) submit(() => onSendFile(file));
  }

  return (
    <div className="chat-thread">
      <div className="chat-log" ref={log} role="log" aria-label="Conversation" tabIndex={0}>
        {intro}
        {messages.map(({ id, sender, body, file, createdAt }) => (
          <div key={id} className={`chat-message ${sender === self ? "chat-message--own" : ""} chat-message--${sender}`}>
            <small>{names[sender]} · <time dateTime={createdAt}>{time.format(new Date(createdAt))}</time></small>
            {body && <p>{body}</p>}
            {file && <ChatFile file={file} onLoad={scrollDown} />}
          </div>
        ))}
        {typeof footer === "function" ? footer((body) => submit(() => onSend(body)), paused || pending) : footer}
      </div>
      {error && <p className="chat-error" role="alert">{error}</p>}
      {!closed && (
        <form className="chat-composer" onSubmit={sendTyped}>
          <button type="button" className="chat-icon-button" disabled={paused || pending} aria-label="Send a file"
            title="PDF, image or video up to 10 MB" onClick={() => picker.current.click()}><Paperclip size={19} /></button>
          <input ref={picker} type="file" hidden accept={FILE_TYPES} onChange={sendPicked} />
          <textarea ref={input} rows={1} maxLength={2000} aria-label="Message" placeholder={placeholder} value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) sendTyped(event);
            }} />
          <button type="submit" className="chat-icon-button chat-send" disabled={paused || pending || !text.trim()} aria-label="Send message">
            <SendHorizontal size={19} />
          </button>
        </form>
      )}
    </div>
  );
}
