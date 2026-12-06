import { useEffect, useId, useRef, useState, useSyncExternalStore, type FormEvent, type RefObject } from "react";
import { CarStage } from "./car-stage";
import { checkAnswer, isUnlocked, subscribeUnlock, unlock } from "./gate";
import { StarBadge } from "./star-badge";
import styles from "./dad.module.css";

// All of the page's words live here. Edit freely.
const COPY = {
  lock: {
    eyebrow: "A note for Dad",
    heading: "Locked, like the garage",
    question: "What colour was your second quad?",
    placeholder: "Type your answer",
    submit: "Unlock",
    checking: "Checking…",
    wrong: ["Not quite. Have another go.", "Still not it. Think back to the garage.", "Close the bonnet and try again."],
    unsupported: "This browser can't check the answer. Try opening the link in Safari or Chrome.",
  },
  note: {
    heading: "Happy Birthday, Dad",
    paragraphs: [
      "Thank you for every lift, every fixed thing, every bit of advice I pretended not to need and then used anyway.",
      "You taught me that good things are built carefully and looked after properly, whether that's a car, a house or a family. I think about that more than you'd guess.",
      "I couldn't wrap a CLK 55 AMG, so I built you one instead. It's below. Spin it round, flick the lights on and give it a rev.",
      "Hope today is a good one. Love you.",
    ],
    signature: "— Lu",
  },
  car: {
    heading: "Your CLK 55 AMG",
    caption: "W209 coupé, 5.4-litre V8. Drag sideways to turn it.",
  },
  footer: "Made by Lu for Dad's birthday",
} as const;

export default function DadPage() {
  const unlocked = useSyncExternalStore(subscribeUnlock, isUnlocked, () => false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const focusNote = useRef(false);

  useEffect(() => {
    if (!unlocked || !focusNote.current) return;
    focusNote.current = false;
    headingRef.current?.focus();
  }, [unlocked]);

  return (
    <div className={styles.page} data-dad-state={unlocked ? "unlocked" : "locked"}>
      {unlocked ? (
        <Note headingRef={headingRef} />
      ) : (
        <LockScreen onUnlock={() => { focusNote.current = true; unlock(); }} />
      )}
    </div>
  );
}

function Wordmark({ className }: { className?: string }) {
  return (
    <span className={`${styles.wordmark} ${className ?? ""}`} aria-label="CLK 55 AMG">
      <span className={styles.wordmarkModel} aria-hidden="true">CLK 55</span>
      <span className={styles.wordmarkAmg} aria-hidden="true">AMG</span>
    </span>
  );
}

function LockScreen({ onUnlock }: { onUnlock: () => void }) {
  const inputId = useId();
  const messageId = useId();
  const [answer, setAnswer] = useState("");
  const [attempts, setAttempts] = useState(0);
  const [message, setMessage] = useState("");
  const [checking, setChecking] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (checking) return;
    if (!globalThis.crypto?.subtle) {
      setMessage(COPY.lock.unsupported);
      return;
    }
    setChecking(true);
    const correct = await checkAnswer(answer).catch(() => false);
    setChecking(false);
    if (correct) {
      onUnlock();
      return;
    }
    setMessage(COPY.lock.wrong[attempts % COPY.lock.wrong.length]);
    setAttempts(attempts + 1);
  }

  return (
    <section className={styles.lock} aria-labelledby={`${inputId}-heading`}>
      <div className={styles.lockCard}>
        <StarBadge size={72} className={styles.lockBadge} />
        <Wordmark className={styles.lockWordmark} />
        <p className={styles.eyebrow}>{COPY.lock.eyebrow}</p>
        <h1 id={`${inputId}-heading`} className={styles.lockHeading}>{COPY.lock.heading}</h1>
        <form className={styles.lockForm} onSubmit={submit} noValidate>
          <label htmlFor={inputId} className={styles.question}>{COPY.lock.question}</label>
          <input
            id={inputId}
            className={styles.answer}
            name="answer"
            type="text"
            value={answer}
            onChange={(event) => setAnswer(event.target.value)}
            placeholder={COPY.lock.placeholder}
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="go"
            aria-invalid={message ? true : undefined}
            aria-describedby={messageId}
          />
          <button type="submit" className={styles.submit} disabled={checking}>
            {checking ? COPY.lock.checking : COPY.lock.submit}
          </button>
          <p id={messageId} className={styles.lockMessage} aria-live="polite" role="status">
            {message && <span key={attempts}>{message}</span>}
          </p>
        </form>
      </div>
    </section>
  );
}

function Note({ headingRef }: { headingRef: RefObject<HTMLHeadingElement | null> }) {
  return (
    <>
      <header className={styles.header}>
        <StarBadge size={40} title="Mercedes-Benz star" />
        <Wordmark />
      </header>

      <article className={styles.note} aria-labelledby="dad-note-heading">
        <h1 id="dad-note-heading" ref={headingRef} tabIndex={-1} className={styles.noteHeading}>
          {COPY.note.heading}
        </h1>
        <Ornament />
        {COPY.note.paragraphs.map((paragraph) => <p key={paragraph}>{paragraph}</p>)}
        <p className={styles.signature}>{COPY.note.signature}</p>
      </article>

      <section className={styles.carSection} aria-labelledby="dad-car-heading">
        <h2 id="dad-car-heading" className={styles.carHeading}>
          <StarBadge size={28} />
          {COPY.car.heading}
        </h2>
        <p className={styles.carCaption}>{COPY.car.caption}</p>
        <CarStage />
      </section>

      <footer className={styles.footer}>
        <Ornament />
        <p>{COPY.footer}</p>
        <a href="/">luinbytes.dev</a>
      </footer>
    </>
  );
}

function Ornament() {
  return (
    <div className={styles.ornament} aria-hidden="true">
      <span />
      <StarBadge size={28} />
      <span />
    </div>
  );
}
