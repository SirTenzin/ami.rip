import Music from "./Music";
import "./intro.css";

export default function Intro() {
  return (
    <header className="intro">
      <img className="portrait" width="64" height="64" src="/pfp.png" alt="" />
      <h1>
        amianthus <span>tanvir ahmed</span>
      </h1>
      <div className="byline">
        <div className="role">
          founding software engineer{" "}
          <span className="company">
            @{" "}
            <a href="https://useautumn.com" target="_blank" rel="noreferrer">
              autumn
              <svg aria-hidden="true" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5">
                <path d="M3 11 11 3M4 3h7v7" />
              </svg>
            </a>
            .
          </span>
        </div>
        <Music />
      </div>
      <div className="bio">
        skipped uni to work at a yc startup; saved myself from the depths of tech consulting, started building
        the world's best billing database.
      </div>
    </header>
  );
}
