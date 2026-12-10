import { SMTPServer } from "smtp-server";
import { expect } from "@playwright/test";

export async function openTestInbox() {
  const messages = [];
  const inbox = { accepting: true, messages };
  const smtp = new SMTPServer({
    authOptional: true,
    disabledCommands: ["STARTTLS"],
    onData(stream, session, done) {
      const chunks = [];
      stream.on("data", (chunk) => chunks.push(chunk));
      stream.once("error", done);
      stream.once("end", () => {
        if (!inbox.accepting) return done(new Error("Test inbox temporarily unavailable"));
        messages.push({ to: session.envelope.rcptTo.map((rcpt) => rcpt.address), raw: Buffer.concat(chunks).toString() });
        done(null, "Message accepted");
      });
    }
  });
  await new Promise((resolve, reject) => {
    smtp.once("error", reject);
    smtp.listen(0, "127.0.0.1", resolve);
  });
  inbox.env = {
    SMTP_HOST: "127.0.0.1", SMTP_PORT: String(smtp.server.address().port), SMTP_FROM: "billing@example.test",
    SMTP_SECURE: "false", SMTP_REQUIRE_TLS: "false", SMTP_USER: "", SMTP_PASSWORD: ""
  };
  inbox.close = () => new Promise((resolve) => smtp.close(resolve));
  return inbox;
}

export async function assertInvoiceReceived(inbox, recipient, number, downloadedPdf) {
  const received = () => inbox.messages.filter((message) => message.to.includes(recipient));
  await expect.poll(() => received().length, { timeout: 15000 }).toBe(1);
  const { raw } = received()[0];
  expect(raw).toContain(`filename=${number}.pdf`);
  const encoded = raw.match(/Content-Disposition: attachment;[^\r\n]+\r?\n\r?\n([A-Za-z0-9+/=\r\n]+)\r?\n--/i);
  expect(encoded).toBeTruthy();
  expect(downloadedPdf.subarray(0, 5).toString()).toBe("%PDF-");
  expect(Buffer.from(encoded[1], "base64").equals(downloadedPdf)).toBe(true);
}
