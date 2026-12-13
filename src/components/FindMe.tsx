import { icons } from "./social-icons";
import LinkIcon from "./LinkIcon";

const links = {
  twitter: "https://twitter.com/amianthus_",
  github: "https://github.com/SirTenzin",
  linkedin: "https://linkedin.com/in/tanvir-ahmed-tii",
  email: "mailto:tanvir@useautumn.com",
};

export default function FindMe() {
  return (
    <nav className="social" aria-label="Find me">
      {(Object.keys(links) as (keyof typeof links)[]).map((name) => (
        <a
          href={links[name]}
          key={name}
          target={name === "email" ? undefined : "_blank"}
          rel={name === "email" ? undefined : "noreferrer"}
        >
          <svg viewBox={icons[name].viewBox} aria-hidden="true" fill="currentColor">
            <metadata>
              Font Awesome Free 5 by Fonticons, Inc. https://fontawesome.com/ — CC BY 4.0
              https://creativecommons.org/licenses/by/4.0/
            </metadata>
            <path d={icons[name].d} />
          </svg>
          {name}
          <LinkIcon />
        </a>
      ))}
    </nav>
  );
}
