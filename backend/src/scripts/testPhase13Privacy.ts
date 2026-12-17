import { scrubSensitiveDataFromPrompt } from "../services/geminiAiService";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const scrubbed = scrubSensitiveDataFromPrompt(
  "Name: Sana Tariq, email sana@example.com, phone +92 300 1234567, CNIC 12345-1234567-1, address House 12 Street 4 Gulberg, card 4242 4242 4242 4242"
);

assert(!scrubbed.includes("sana@example.com"), "Email must be redacted.");
assert(!scrubbed.includes("300 1234567"), "Phone must be redacted.");
assert(!scrubbed.includes("12345-1234567-1"), "National ID must be redacted.");
assert(!scrubbed.includes("4242 4242 4242 4242"), "Payment card must be redacted.");
assert(scrubbed.includes("[REDACTED_PERSONAL_DATA]") || scrubbed.includes("[REDACTED_ADDRESS]"), "Personal data labels must be redacted.");
console.log("PASS: Phase 13 prompt PII redaction tests succeeded.");
