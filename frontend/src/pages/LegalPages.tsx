import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { api } from '../api/client';
import type { AppSettings } from '../api/types';
import { Logo } from '../components/Logo';
import { useStudioLook } from '../hooks/useStudioLook';
import '../styles/legal.css';

/** Change this date whenever the text of a page changes. */
const PRIVACY_UPDATED = '26 December 2026';
const TERMS_UPDATED = '26 December 2026';

/** Who runs this site, from OPERATOR_NAME and CONTACT_EMAIL in backend/.env. */
function useOperator() {
  const [operator, setOperator] = useState({ name: '', email: '' });
  useEffect(() => {
    api<Pick<AppSettings, 'operator'>>('/settings')
      .then((s) => setOperator(s.operator))
      .catch(() => undefined);
  }, []);
  return operator;
}

const Out = ({ to, children }: { to: string; children: ReactNode }) => (
  <a className="link" href={to} target="_blank" rel="noreferrer">
    {children}
  </a>
);

function LegalFrame({ title, updated, children }: { title: string; updated: string; children: ReactNode }) {
  useStudioLook();
  return (
    <div className="legal">
      <header>
        <Link to="/" aria-label="Vidzzora home">
          <Logo size={22} />
        </Link>
        <nav aria-label="Legal">
          <Link to="/privacy">Privacy</Link>
          <Link to="/terms">Terms</Link>
        </nav>
      </header>
      <main>
        <h1>{title}</h1>
        <p className="legal-date">Last changed on {updated}</p>
        {children}
      </main>
    </div>
  );
}

function Contact({ email }: { email: string }) {
  return email ? (
    <a className="link" href={`mailto:${email}`}>
      {email}
    </a>
  ) : (
    <>the site owner</>
  );
}

export function PrivacyPage() {
  const { name, email } = useOperator();
  return (
    <LegalFrame title="Privacy policy" updated={PRIVACY_UPDATED}>
      <p>
        Vidzzora turns a topic into a video and can post it to your YouTube channel. {name ? `It is run by ${name}. ` : ''}This page says what Vidzzora saves
        about you, who receives it and how you delete it. Questions go to <Contact email={email} />.
      </p>

      <h2>What Vidzzora saves</h2>
      <ul>
        <li>Your name, email address and password. The password is stored as a one-way hash, so nobody can read it.</li>
        <li>What you make: topics, scripts, pictures, voice recordings, videos and schedules.</li>
        <li>Your connected YouTube channel: its name, its ID and a Google permission token. The token is encrypted.</li>
        <li>
          A recording of your voice, if you let Vidzzora copy it, and when you confirmed that the voice is your own. It is used only to read your own videos and
          stays on Vidzzora's server.
        </li>
        <li>Your own Cloudflare key, if you add one. It is encrypted.</li>
        <li>An activity log of changes, such as "video posted", with your email address and the time.</li>
        <li>How often each page is opened, counted per day without your name, account, address or device.</li>
        <li>A short technical report when a page breaks, without your name or account.</li>
      </ul>
      <p>
        Your browser keeps your login in its local storage. While you connect a channel, one cookie is set for a few minutes to protect the sign-in. Vidzzora
        uses no advertising or tracking cookies.
      </p>

      <h2>Your YouTube channel</h2>
      <p>
        Vidzzora uses YouTube API Services. When you connect a channel, it asks Google for two permissions: to upload videos, and to read your channel's name
        and ID. It uploads only the videos you post or schedule. By using this feature you also accept the{' '}
        <Out to="https://www.youtube.com/t/terms">YouTube Terms of Service</Out>, and the <Out to="https://policies.google.com/privacy">Google Privacy Policy</Out>{' '}
        applies.
      </p>
      <p>
        Vidzzora's use of information received from Google APIs follows the{' '}
        <Out to="https://developers.google.com/terms/api-services-user-data-policy">Google API Services User Data Policy</Out>, including the Limited Use
        requirements. This information is not sold, not used for advertising and not used to train AI models.
      </p>
      <p>
        You can disconnect a channel on the Channels page at any time. Vidzzora then deletes the token and asks Google to cancel it. You can also cancel access
        in your <Out to="https://myaccount.google.com/connections">Google account</Out>.
      </p>

      <h2>Who receives your content</h2>
      <p>Vidzzora sends only what each service needs to do its work:</p>
      <ul>
        <li>
          Script writers receive your topic and script: Google Gemini, Groq, Cerebras, OpenRouter, NVIDIA, Cloudflare or Pollinations, whichever is switched on
          and free at that moment.
        </li>
        <li>Picture makers receive the description of each picture: Cloudflare, Pollinations or MiniMax.</li>
        <li>YouTube receives the videos you post, with their title, description and thumbnail.</li>
        <li>The hosting and email companies store and deliver data for Vidzzora.</li>
      </ul>
      <p>Your name, email and password are never sent to the script or picture services, and neither is your voice. Do not put private information in a topic or script.</p>

      <h2>How long it is kept</h2>
      <p>
        Your data is kept while you have an account. A deleted video and its files are removed from the server, normally within minutes. So is
        the recording of your voice when you delete it on the Voice page. To delete everything,
        open Account and choose "Delete my account". Backup copies are overwritten after 14 days. The activity log keeps the kind of event and its time, without
        your email address.
      </p>
      <p>Videos already posted to YouTube stay on your channel until you delete them there.</p>

      <h2>Your rights</h2>
      <p>
        You can ask for a copy of your data, a correction or its deletion by writing to <Contact email={email} />. Depending on where you live, you may also
        complain to your data protection authority.
      </p>

      <h2>Children</h2>
      <p>Vidzzora is not meant for anyone under 13, or under the age at which your country lets you agree to this yourself.</p>

      <h2>Changes</h2>
      <p>If this policy changes, the new text appears here with a new date. An important change is also announced inside the app.</p>
    </LegalFrame>
  );
}

export function TermsPage() {
  const { name, email } = useOperator();
  return (
    <LegalFrame title="Terms of service" updated={TERMS_UPDATED}>
      <p>
        These terms apply when you use Vidzzora{name ? `, which is run by ${name}` : ''}. By creating an account you accept them and the{' '}
        <Link to="/privacy" className="link">
          privacy policy
        </Link>
        .
      </p>

      <h2>Your account</h2>
      <ul>
        <li>Use your own email address and keep your password private.</li>
        <li>You are responsible for what is done with your account. Tell us if someone else is using it.</li>
        <li>You must be at least 13, and old enough in your country to accept these terms.</li>
      </ul>

      <h2>Your videos</h2>
      <ul>
        <li>What you write, record and make stays yours. You allow Vidzzora to store and process it so that it can make and post your videos.</li>
        <li>Scripts and pictures are made with AI. They can be wrong or look like existing work, so check every video before you post it.</li>
        <li>You are responsible for what you post, including the rights to the text, music, voices and pictures you add.</li>
        <li>Let Vidzzora copy only your own voice. Record another person only with their permission.</li>
        <li>Tell your viewers about AI-made content where YouTube or the law asks for it.</li>
      </ul>

      <h2>What is not allowed</h2>
      <ul>
        <li>Illegal or hateful content, sexual content involving minors, threats, scams, spam, or content that harms or imitates real people.</li>
        <li>Trying to reach another person's account, keys or channel, or to get around the app's limits.</li>
        <li>Anything that breaks the rules of YouTube or of another service Vidzzora uses.</li>
      </ul>
      <p>An account that does this can be blocked or deleted.</p>

      <h2>YouTube</h2>
      <p>
        Vidzzora uses YouTube API Services. If you connect a channel, you also accept the{' '}
        <Out to="https://www.youtube.com/t/terms">YouTube Terms of Service</Out>.
      </p>

      <h2>The service</h2>
      <p>
        Vidzzora depends on other services, so it can be slow, change or stop. It is offered as it is, without a promise that it always works or that a video
        reaches a certain number of viewers. Keep your own copy of videos that matter to you. As far as the law allows, Vidzzora is not liable for indirect loss
        such as lost income, views or data. Rights that the law gives you as a consumer stay in place.
      </p>

      <h2>Leaving</h2>
      <p>You can delete your account at any time on the Account page.</p>

      <h2>Changes and contact</h2>
      <p>
        If these terms change, the new text appears here with a new date. Questions go to <Contact email={email} />.
      </p>
    </LegalFrame>
  );
}
