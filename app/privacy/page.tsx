import styles from "@/components/ridge/plain-page.module.css";

export default function PrivacyPage() {
  return (
    <div className={styles.page}>
      <a className={styles.skip} href="#main">Skip to content</a>
      <a className={styles.mark} href="/">Lu</a>
      <main id="main" className={styles.main} tabIndex={-1}>
        <article>
          <h1 className={styles.title}>Privacy Policy</h1>
          <p className={styles.updated}>
            Last updated <time dateTime="2026-12-27">27 Dec 2026</time>
          </p>

          <div className={styles.card}>
            <p>
              This policy covers the apps Lu publishes and this website. Lu
              doesn't sell or share anyone's data, and nothing here runs ads or
              analytics.
            </p>

            <section id="watch-faces">
              <h2>Bitcrush and Afterglow watch faces</h2>
              <p>
                The Bitcrush and Afterglow watch faces for Wear OS collect nothing. They
                contain no code, so they cannot store, send or share personal data, and
                they have no ads, analytics or tracking.
              </p>
              <p>
                Complications you add, such as battery, steps, heart rate or calendar
                events, come from your watch and the apps on it. The watch face only
                draws them on your screen and never stores or sends them.
              </p>
            </section>

            <section id="patter">
              <h2>Patter keyboard</h2>
              <p>
                Patter is a fully local Android keyboard with no internet permission.
                It collects nothing. Its full policy is on the{" "}
                <a href="/patter/privacy.html">Patter privacy page</a>.
              </p>
            </section>

            <section id="website">
              <h2>This website</h2>
              <p>
                luinbytes.dev sets no cookies and has no analytics. To show the
                Projects list, your browser asks GitHub's public API for Lu's repos,
                so GitHub sees that request like any other visit. The result is kept
                in your browser's session storage until you close the tab, and reused
                for ten minutes before your browser asks again. It is never sent to
                Lu.
              </p>
            </section>

            <section id="changes">
              <h2>Changes</h2>
              <p>
                If this policy changes, the date at the top of this page changes with
                it.
              </p>
            </section>

            <section>
              <h2>Contact</h2>
              <p>
                <a href="mailto:0x6c75@gmail.com">0x6c75@gmail.com</a>
              </p>
            </section>
          </div>

          <a className={styles.home} href="/">Back to luinbytes.dev</a>
        </article>
      </main>
    </div>
  );
}
