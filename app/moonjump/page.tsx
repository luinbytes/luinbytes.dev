import styles from "@/components/ridge/moonjump.module.css";

const REPO = "https://github.com/luinbytes/moonjump";
const IMAGES = "/images/moonjump";

const CHEATS = [
  ["Moon jump", "Hold a button to float. Let go to come down."],
  ["Super speed", "Hold A to go far past 150cc. B still brakes."],
  ["Endless star", "Star power that never runs out."],
  ["Full coins", "Keeps your race coins at the maximum."],
  ["Instant turbos", "Any drift gives the best mini-turbo."],
  ["Pick your item", "Choose what every item box gives you."],
] as const;

const EXTRAS = [
  ["Super Mario 3D Land", "European version", "Endless star, a life per coin, pocket power-ups. 11 cheats."],
  ["New Super Mario Bros. 2 Special Edition", "European version", "Always Tanooki, endless time, 99 lives. 13 cheats."],
  ["Pokémon X", "Update 1.5", "Full health, max money, instant text. 8 cheats."],
  ["Mario Kart 7", "European version, update 1.2", "No ink, lightning proof, quick recovery. 8 more cheats."],
] as const;

/** Both 3DS screens, drawn by the plugin at 400x240 and 320x240 and saved at double size. */
function Screens({ shot, alt, eager }: { shot: string; alt: string; eager?: boolean }) {
  const loading = eager ? "eager" : "lazy";
  return (
    <div className={styles.screens} role="img" aria-label={alt}>
      <img src={`${IMAGES}/${shot}-top.png`} width={800} height={480} alt="" loading={loading} />
      <img src={`${IMAGES}/${shot}-bottom.png`} width={640} height={480} alt="" loading={loading} />
    </div>
  );
}

export default function MoonjumpPage() {
  return (
    <div className={styles.page} data-scene="">
      <a className="skip" href="#main">Skip to content</a>
      <header className={styles.header}>
        <a className={styles.mark} href="/">Lu</a>
      </header>

      <main id="main" tabIndex={-1} className={styles.main}>
        <div className={styles.hero}>
          <canvas className={styles.sky} aria-hidden="true" data-sky="" />
          <div>
            <h1 className={styles.title}>Moonjump</h1>
            <p className={styles.lede}>
              A cheat menu that opens inside your 3DS game. Hold L and Select, switch something on, and go
              straight back to playing.
            </p>
            <p className={styles.actions}>
              <a className={styles.primary} href={`${REPO}/releases/latest`}>Download</a>
              <a className={styles.secondary} href="#install">How to install it</a>
            </p>
            <p className={styles.small}>Free and open source. Needs a 3DS with Luma3DS.</p>
          </div>
          <Screens
            eager
            shot="cheats"
            alt="Moonjump's Cheats tab. Moon jump and Endless star are on. The top screen explains the chosen cheat."
          />
        </div>

        <div className={styles.ground}>
          <section className={styles.split} aria-labelledby="cheats">
            <div>
              <h2 id="cheats">Six cheats for Mario Kart 7</h2>
              <p>
                They're built in and ready to switch on, for the European game on version 1.2. You can give each one
                its own button, or two held together, so it only works while you hold them.
              </p>
            </div>
            <dl className={styles.cheats}>
              {CHEATS.map(([name, what]) => (
                <div key={name}>
                  <dt>{name}</dt>
                  <dd>{what}</dd>
                </div>
              ))}
            </dl>
          </section>

          <section className={styles.split} aria-labelledby="extras">
            <div>
              <h2 id="extras">Extra cheats for four games</h2>
              <p>
                These are optional. <strong>None of them has been tried on a real 3DS yet</strong>, so back up your save
                first. Some change your save, and the healing cheats in Pokémon X may heal the opponent too.
              </p>
              <p>
                To add them, download <code>moonjump-cheats.zip</code> from the{" "}
                <a href={`${REPO}/releases/latest`}>latest release</a>, unpack it, and copy its <code>luma</code> folder
                to the root of your SD card. They show up in the Cheats tab, under Built in.
              </p>
              <p>
                They build on work by FlagBrew's Sharkive, mk7re's MK7-Memory and Reshiban. Thank you! Some of it has no
                stated licence, so Moonjump's open source licence doesn't cover those parts.{" "}
                <a href={`${REPO}/blob/main/cheats/SOURCES.md`}>See what came from whom</a>.
              </p>
            </div>
            <dl className={styles.cheats}>
              {EXTRAS.map(([game, version, what]) => (
                <div key={game}>
                  <dt>{game}</dt>
                  <dd>{version}</dd>
                  <dd>{what}</dd>
                </div>
              ))}
            </dl>
          </section>

          <section aria-labelledby="search">
            <h2 id="search">Playing something else? Find your own</h2>
            <p>
              Coins, lives, laps. If the game keeps count of it, you can look for the number and change it.
            </p>
            <ol className={styles.steps}>
              <li>
                <Screens shot="search" alt="The Search tab, looking for the exact number 10, with one match left." />
                <h3>Search for the number</h3>
                <p>Type in what you see, play until it changes, then search again. Each round leaves fewer matches.</p>
              </li>
              <li>
                <Screens shot="matches" alt="One match left, with a Y: save button next to it." />
                <h3>Change it</h3>
                <p>Set a new number, or hold it so the game can't change it back.</p>
              </li>
              <li>
                <Screens shot="saved" alt="The Saved group in the Cheats tab, with a value named Coins that is now 10." />
                <h3>Save it with a name</h3>
                <p>Next time it's waiting in your Cheats tab, so you don't have to search again.</p>
              </li>
            </ol>
          </section>

          <section className={styles.split} aria-labelledby="agents">
            <div>
              <h2 id="agents">Or ask your AI agent to do it</h2>
              <p>
                Connect Moonjump to an AI agent on your Mac or PC over your own Wi‑Fi, then ask for what you want: "find
                my coins and set them to 100". The agent does the searching while you play. It needs to support MCP.
              </p>
              <p>
                It's off every time a game starts. You switch it on in the Connect tab and pair it with a code from
                the 3DS.
              </p>
            </div>
            <Screens shot="connect" alt="The Connect tab, with the connection off and no pairing code yet." />
          </section>

          <section className={styles.split} aria-labelledby="install">
            <div>
              <h2 id="install">Install</h2>
              <p>You need a 3DS running Luma3DS 13.0 or newer. It's been tested on 13.5.</p>
              <p>
                Luma has one spot for a plugin that loads in every game, called <code>default.3gx</code>. Moonjump goes
                there. If you already have a plugin in that spot, move it somewhere safe first, because this replaces
                it.
              </p>
            </div>
            <div>
              <ol className={styles.install}>
                <li>
                  Download <code>moonjump.3gx</code> from the <a href={`${REPO}/releases/latest`}>latest release</a>.
                </li>
                <li>
                  Copy it to your SD card as <code>/luma/plugins/default.3gx</code>.
                </li>
                <li>
                  On the 3DS, hold L, Down and Select to open Rosalina, and switch on Plugin Loader.
                </li>
                <li>Start a game and hold L and Select. That's the menu.</li>
              </ol>
              <p>To update, download the new file and overwrite the old one. To remove Moonjump, delete it.</p>
            </div>
          </section>

          <section aria-labelledby="tested">
            <h2 id="tested">What's been tested</h2>
            <div className={styles.tested}>
              <div>
                <h3>Worked on Lu's 3DS</h3>
                <ul>
                  <li>The six Mario Kart 7 cheats</li>
                  <li>Picking your own buttons</li>
                  <li>Touch controls</li>
                  <li>Searching for numbers and changing them</li>
                  <li>Saved values</li>
                  <li>The AI agent connection, even when you switch games</li>
                </ul>
                <p>That's one original 3DS.</p>
              </div>
              <div>
                <h3>In there, but not proven yet</h3>
                <ul>
                  <li>New 3DS and 2DS models</li>
                  <li>The extra cheats, and loading your own cheat files</li>
                  <li>Pausing cheats in multiplayer</li>
                  <li>Backing up a game's save from the menu</li>
                </ul>
                <p>
                  Tried one of these? <a href={`${REPO}/issues`}>Say how it went</a>.
                </p>
              </div>
            </div>
          </section>

          <section aria-labelledby="before">
            <h2 id="before">Before you play</h2>
            <div className={styles.notes}>
              <p>
                <strong>Keep it to single player.</strong> Cheating against other people ruins their game and can get
                you banned. In most games Moonjump can't tell when you're online, so that part is up to you.
              </p>
              <p>
                <strong>Back up your saves.</strong> Changing the wrong number can crash a game, and a game can save
                what you changed.
              </p>
              <p>
                <strong>Used NTR's Remote Play?</strong> Turn the 3DS fully off before you open Moonjump or switch games.
                Switching games after Remote Play crashed Lu's 3DS once, and we don't know the cause for sure.
              </p>
              <p>
                <strong>Stuck on "Looking for Wi‑Fi"?</strong> The Connect tab can get stuck there after the Wi‑Fi drops.
                Restarting the 3DS fixes it.
              </p>
              <p>
                <strong>It's made with AI.</strong> AI agents take a build plan, spec it and build it, then Lu checks the code
                and verifies it on their own 3DS. All of it is on <a href={REPO}>GitHub</a> if you want to check.
              </p>
              <p>Moonjump is a fan project. Nintendo has nothing to do with it.</p>
            </div>
          </section>

          <a className={styles.secondary} href="/">Back to luinbytes.dev</a>
        </div>
      </main>
    </div>
  );
}
