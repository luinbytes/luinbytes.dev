import { Fragment } from "react";
import styles from "@/components/ridge/not-found.module.css";
import { STOPS, stopHash } from "@/components/ridge/ridge-copy";

export default function NotFound() {
  return (
    <div className={styles.page} data-scene="">
      <canvas className={styles.sky} aria-hidden="true" data-sky="" />
      <a className={styles.skip} href="#main">Skip to content</a>
      <header className={styles.header}>
        <a className={styles.mark} href="/">Lu</a>
        <span className={styles.num}>404</span>
      </header>

      <main id="main" className={styles.main} tabIndex={-1}>
        <h1 className={styles.title}>Off the map</h1>
        <p className={styles.lede}>There is no path here. The trail picks up again back at the ridge.</p>
        <a className={styles.back} href="/" data-ledge="">
          Back to the ridge
          <span aria-hidden="true">→</span>
        </a>
      </main>

      <nav className={styles.way} aria-label="Sections">
        {STOPS.map(({ index, id, title }) => (
          <Fragment key={id}>
            {index > 0 && <span className={styles.track} aria-hidden="true" data-track="" />}
            <a className={styles.wp} href={`/${stopHash(index)}`}>
              <i aria-hidden="true" />
              <span>{title}</span>
            </a>
          </Fragment>
        ))}
      </nav>
    </div>
  );
}
