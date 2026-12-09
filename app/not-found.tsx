import styles from "@/components/ridge/plain-page.module.css";

export default function NotFound() {
  return (
    <div className={styles.page}>
      <a className={styles.skip} href="#main">Skip to content</a>
      <a className={styles.mark} href="/">Lu</a>
      <main id="main" className={styles.main} tabIndex={-1}>
        <p className={styles.code}>404</p>
        <h1 className={styles.title}>Off the map</h1>
        <p className={styles.lede}>There is no path here.</p>
        <a className={styles.home} href="/">Back to the ridge</a>
      </main>
    </div>
  );
}
