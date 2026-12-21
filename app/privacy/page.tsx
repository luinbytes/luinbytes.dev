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
            Last updated <time dateTime="2026-12-21">21 Dec 2026</time>
          </p>

          <div className={styles.card}>
            <p>
              This page covers Lu's watch faces on Google Play and personal software
              that Lu runs on luinbytes.dev.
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

            <section>
              <h2>Lumi Health</h2>
              <p>
                Lu uses an OAuth client named Lumi Health. That client is personal
                software for the site owner's own tools. It is not a public product
                and it is not a multi-user service.
              </p>
            </section>

            <section>
              <h2>What Lumi Health may request</h2>
              <p>
                The OAuth client may request read-only access to a Google Health
                profile, settings, and sleep data.
              </p>
            </section>

            <section>
              <h2>How Lumi Health data is used</h2>
              <p>
                Requested data is used only on the owner's own machines for personal
                use. It is not sold. It is not shared with third parties.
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
