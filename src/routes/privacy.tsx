/**
 * This page is agenticlibrary.app's own, written for the service Orhun Akkan runs there: Cloudflare, Resend, the
 * server's 14-day access log and its backups are facts about that site, not about the code. If you run Folio for other
 * people, rewrite it for your own service before you open it.
 */
import { msg } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { createFileRoute, Link } from '@tanstack/react-router'
import { Contact } from '~/client/components/Contact'
import { LegalPage, legalLink, Part } from '~/client/components/LegalPage'
import { getSiteContact } from '~/server/functions'
import { pageI18n } from '~/shared/i18n/catalogs'
import { legalHead, PRIVACY_UPDATED } from '~/shared/lib/site'

/**
 * Translations of this page aren't published as they come: the site's owner reviews a translated privacy page before it goes
 * live, and the English text is the version that counts wherever a translation differs from it.
 */
const DESCRIPTION = msg`What Folio keeps about you, why, and for how long.`

export const Route = createFileRoute('/privacy')({
  loader: () => getSiteContact(),
  head: ({ match }) => {
    const i18n = pageI18n(match.context)
    return legalHead(i18n._(msg`Privacy`), '/privacy', i18n._(DESCRIPTION), match.context.appOrigin)
  },
  component: PrivacyPage,
})

function PrivacyPage() {
  const contact = Route.useLoaderData()
  const { t } = useLingui()
  return (
    <LegalPage title={t`Privacy`} titleTestId="privacy-title" lead={t(DESCRIPTION)} updated={PRIVACY_UPDATED}>
      <Part id="visiting" title={t`Visiting Folio`}>
        <p>
          <Trans>
            Folio sets no cookie until you sign in. Your settings and reading places are kept in this browser’s storage,
            on your device, and Folio’s server doesn’t receive them until you sign in and they’re saved to your account.
          </Trans>
        </p>
        <p>
          <Trans>
            To show the time left, Folio learns how fast you read from how long you spend on each page. That stays in
            this browser and is never sent to Folio.
          </Trans>
        </p>
        <p>
          <Trans>
            Whether you turned off the recap offered after a week away, and which offers you dismissed, are kept in this
            browser too. Nothing goes to the AI provider until you press Recap.
          </Trans>
        </p>
        <p>
          <Trans>
            Every request passes through Cloudflare, which carries the site to Folio’s server. The server’s access log
            records your IP address and the page you asked for, and keeps them for up to 14 days.
          </Trans>
        </p>
        <p>
          <Trans>
            Folio’s own log records each request too, for up to 14 days: the page, without anything after a question
            mark, whether it worked, how long it took, a random id for the request, and, when you’re signed in, your
            account’s number. Errors are logged with their details, with keys and tokens removed. When an error happens,
            Folio can send it to an error tracker its operator runs: the error, where in the code it happened, the
            request’s id and the page. It never sends what you sent with the request, or anything from your books, notes
            or questions.
          </Trans>
        </p>
        <p>
          <Trans>
            Books you download stay in this browser until you remove them. Your own books’ downloads are deleted when
            you sign out, and after 30 days without a connection.
          </Trans>
        </p>
        <p>
          <Trans>
            Your highlights and bookmarks in a downloaded book are kept in this browser with it, so they show offline.
            Changes you make to them offline wait in this browser until they’re sent to your account, once you’re back
            online. Both are deleted when you sign out, and when you remove the download.
          </Trans>
        </p>
        <p>
          <Trans>
            GitHub repositories you download stay in this browser until you remove them. They’re deleted when you sign
            out, when you remove the repository from your account, and after 30 days without a connection.
          </Trans>
        </p>
        <p>
          <Trans>
            Audiobooks you download stay in this browser until you remove them, from the audiobook’s page or your
            account page. They’re deleted when you sign out, when you delete the audiobook from your account, and after
            30 days without a connection.
          </Trans>
        </p>
        <p>
          <Trans>
            If you download the Folio voice, its files come from Folio’s own server and stay in this browser until you
            remove them from the Voice menu. It speaks on your device: the text of the book you open isn’t sent
            anywhere.
          </Trans>
        </p>
        <p>
          <Trans>
            If you add a font of your own in the reading settings, its file stays in this browser, also after you sign
            out, until you remove it there. Folio’s server never receives it.
          </Trans>
        </p>
        <p>
          <Trans>
            Once you’re signed in, this browser keeps a copy of your pronunciation list, the words you ask read aloud to
            say differently, so voices use it offline too. It’s deleted when you sign out.
          </Trans>
        </p>
        <p>
          <Trans>
            When you run a book’s Python or SQL code, Python, SQLite and Python’s packages download from Folio’s own
            server and stay in this browser’s cache. The code you run stays in your browser, with no network access, and
            isn’t sent to Folio or anyone else.
          </Trans>
        </p>
      </Part>

      <Part id="with-account" title={t`With an account`}>
        <p>
          <Trans>
            Signing up on this site needs an email address, which Folio confirms by sending you a link. If you ask for a
            sign-up link and don’t finish, the address is deleted after 7 days. A link Folio emails you later, to
            confirm a new address or to reset your password, is deleted with the address it went to after 7 days, used
            or not.
          </Trans>
        </p>
        <p>
          <Trans>
            Your account holds your username, a hash of your password (Folio can’t read the password itself) and, if you
            add one, the email address you confirmed. It also holds what you add: your own books, with their pictures
            and any cover you choose (and whether you archived each saved article, and when, and the summary your AI
            model wrote of it and the shelves it suggested, if you asked for them), highlights, notes, bookmarks (and
            the note you may add to one you made while listening), saved flashcards (the card’s text, the page it came
            from, and each review: when, and how well you knew it), words you look up in the dictionary, with their
            sentence and page, unless you turn this off on the Words page, the prompts you save for Ask the book (each
            one’s name and text), the X-Ray you build of a book (the people, places and terms in each chapter, the model
            that found them, and a fingerprint of the chapter’s text, to see if it changed), the notes you write or draw
            in Notes (each one’s title, and the pen strokes on each of its pages, never an image, and for a page you had
            your AI model read, or typed the text of yourself, the text it answered, the model, the text you typed,
            when, and a fingerprint of the page to see whether it changed) and the page colour you chose for them, where
            a note is attached in a book (the book, the page, and a short passage of its text, as a bookmark keeps, or
            the highlight it was drawn from, and whether it shows in the page’s text, and how tall), shelves (and the
            rules of a smart shelf, and which articles your AI model put on them), the stars you gave books, in half
            stars (nobody else ever sees them, and deleting a book you imported, or your account, deletes them), the
            book notes and journal entries you write (with the book and the day each is about, and for an answer you
            saved from Ask the book, its question; deleting a book you imported deletes its notes and entries), your Ask
            conversations (each question and answer, with the pages, or the times in an audiobook, they link to), if you
            choose to keep them in Ask, your quiz results from Ask (each question, the answer you picked or wrote,
            whether it was marked right and by whom, what your AI model said of it, and the chapter it was on, until you
            delete them in Ask, or delete the book or your account), the study guide you had your AI model write for a
            book from what you missed (its text, the pages it links to, and the page it goes up to, until you write it
            again, or delete it, the quiz results, the book or your account), for the daily review, for each highlight
            it has shown you, when it was last shown, when it is due again and whether you chose not to see it again,
            and which highlights it picked for today, the books you removed from your library, your listening queue
            (which books and articles, in which order, until you clear it or delete your account), the words you ask
            read aloud to say differently, and what to say for each, until you delete them, reading and listening
            places, reader settings and the AI and voice models you chose. Your own books’ text is also kept as plain
            text, page by page, so you can search it, and it goes with the book. An API key you save is kept encrypted,
            and is never shown or sent back to your browser.
          </Trans>
        </p>
        <p>
          <Trans>
            For each EPUB or PDF you import, Folio keeps a fingerprint of the file (an MD5 of small samples of it and of
            its name, as KOReader computes them), never the file, so KOReader’s progress sync can find the book and
            Folio can tell you when you pick a file you already have. It says nothing about the book’s text. When you
            pick a file to import, your browser sends the fingerprint of its samples and the book’s title, author and
            ISBN, to check them against your own books; that check keeps nothing. If you use KOReader’s progress sync,
            Folio also keeps the last place KOReader sent for the book, with its device id. Both go with the book,
            they’re in your data’s download, and you can unlink a book on its page.
          </Trans>
        </p>
        <p>
          <Trans>
            If you get a Folio email address on Articles, mail sent to it passes through Cloudflare’s Email Routing to
            Folio’s server. Folio keeps a newsletter’s text, subject and sender, or an attached book file with its name,
            the subject and the sender, only until you save or discard it, and deletes it after 30 days. It also keeps
            whether the sender’s domain passed DMARC, a check that the mail really came from that domain. A newsletter
            you save is kept like any article. For each message, Folio counts how many items and bytes it kept, never
            the subject or sender, to hold each address to 100 messages a day. Turning the address off, or making a new
            one, stops mail to the old one at once. Your address and what waits (without its text or file) are in your
            data’s download, and deleting your account deletes them.
          </Trans>
        </p>
        <p>
          <Trans>
            If you follow feeds on the Feed page, Folio keeps the feeds you follow (their address and title) and the
            posts Folio found in them (title, link, author, a short summary, dates, and whether you saved or dismissed
            each) until you unfollow the feed or delete your account, at most the 200 newest of each feed. Folio’s
            server fetches each feed about once an hour, only for readers seen in the last 30 days, so the site sees
            Folio’s server, not you. A post you save is kept like any article. Your feeds and their posts are in your
            data’s download.
          </Trans>
        </p>
        <p>
          <Trans>
            If you add a passkey, Folio keeps its public key, its credential id, a name for it, when you added it and
            last used it, and whether it’s synced between your devices. Never your fingerprint, face or PIN: those stay
            on your device, which only tells Folio it checked them. Resetting your password removes every passkey.
          </Trans>
        </p>
        <p>
          <Trans>
            If you turn on two-step sign-in, Folio keeps the key it shares with your authenticator app, encrypted, when
            you turned it on and when the last code was used, and a hash of each recovery code (Folio can’t read the
            codes themselves) with when you used it. They’re deleted when you turn it off, when an admin resets your
            password, or with your account; a setup you don’t finish is deleted within two hours. Your data’s download
            says whether it’s on and how many recovery codes are left, never the key or the codes.
          </Trans>
        </p>
        <p>
          <Trans>
            If you link single sign-on, on a server that offers it, Folio keeps the provider’s address, the id it gives
            your account and the email it shared, and when you linked it and last used it: never the provider’s tokens.
            Unlinking it, or deleting your account, removes them.
          </Trans>
        </p>
        <p>
          <Trans>
            If you add GitHub repositories, Folio keeps which ones (their owner, name and the branch or tag you named),
            when you added and last opened each, and which commit it shows you. It never keeps a repository’s files:
            they come from GitHub each time, and are held only in the server’s memory for a while.
          </Trans>
        </p>
        <p>
          <Trans>
            Passages you highlight in a repository’s files are kept with that repository: the file, the commit, the
            passage with a little text either side, its colour and your note. Removing the repository from your account,
            or deleting your account, deletes them, and they’re in your data’s download.
          </Trans>
        </p>
        <p>
          <Trans>
            While you’re signed in, Folio counts the time you spend reading and listening for your reading stats: how
            many seconds in each stretch of reading or listening, on which day, which book it was and when it started,
            and how many words you read through in it, never which page. It also keeps the books you finished and when,
            each book’s reading status (to read, reading, finished or did not finish), the page you stopped at when you
            didn’t finish one, and each time you finished a book again, your daily and yearly goals, and your device’s
            time zone, to know which day is today for you. They’re in your data’s download, they’re deleted with your
            account, and nobody else sees them. Your year in review is worked out from these when you open it. Its image
            is made when you ask for it, and Folio doesn’t keep it or share it.
          </Trans>
        </p>
        <p>
          <Trans>To keep accounts safe, Folio keeps:</Trans>
        </p>
        <ul className="list-disc space-y-2 pl-6">
          <li>
            <Trans>
              your sessions, with their device, IP address and last activity, until they end (30 days at most);
            </Trans>
          </li>
          <li>
            <Trans>
              the access tokens you make for scripts, apps or AI agents, with the name you gave each, whether it can
              only read or also change things, the device and IP address that made it and when it was last used, until
              it ends (30 days at most), never the token itself. A token can read your books’ details, your reading
              progress, highlights, notes and flashcards until it ends or you revoke it. An AI agent connected with it
              to Folio’s MCP server sees the same, can search your books, and can ask questions about a book on your own
              AI key, up to your place in it. Each question counts toward your hourly limit and is logged as one you
              asked, with the token that asked it. Revoking the token ends it;
            </Trans>
          </li>
          <li>
            <Trans>
              the apps you connect by signing in, such as Claude, with the address and name each goes by, whether it can
              only read or also change things, and when you connected it and it was last used, never its tokens, until
              you disconnect it, it goes 30 days unused, or you change your password or sign out everywhere. Each
              question it asks about a book counts toward your hourly limit and is logged as one you asked, with the app
              that asked it;
            </Trans>
          </li>
          <li>
            <Trans>
              the e-reader keys you make, with the name you gave each, when it was made and last used, never the key
              itself. A key can list your own books and articles and download them as EPUB files, and sync your reading
              place with KOReader, until you revoke it, it goes 180 days unused, or you change your password or sign out
              everywhere;
            </Trans>
          </li>
          <li>
            <Trans>
              sign-in attempts, with the IP address, for 30 days, to stop password guessing. The networks your password
              sign-ins in that time and your signed-in sessions came from can still sign in while guessing from
              elsewhere has your username locked;
            </Trans>
          </li>
          <li>
            <Trans>
              the times of frequent requests, such as reads and changes through the API, note saves and KOReader syncs,
              for under two hours, to hold each to its limit; for a failed KOReader sign-in, with the IP address and
              username it gave;
            </Trans>
          </li>
          <li>
            <Trans>
              while you sign in with a passkey or single sign-on, or add a passkey, the IP address it started from, for
              up to two hours;
            </Trans>
          </li>
          <li>
            <Trans>
              an activity log of events such as signing in, changing your password or address, importing a book or
              asking a question, with the IP address, for a year. It records counts and outcomes, never your text, a
              book’s contents or a password. The one exception is a book removed after a legal notice, described below.
              The site’s admins and auditors can look through this log, by account, event, IP address and date, on an
              Activity page, and download it; each download is recorded in the log too. They also see totals for the
              whole site, such as how many accounts and books it has and how much space they take, never whose they are
              or what they are;
            </Trans>
          </li>
          <li>
            <Trans>
              if you read aloud with an online voice (ElevenLabs, OpenAI or your own endpoint), how many characters it
              spoke each minute, with no text, for 31 days, to keep to an hourly limit and show your ElevenLabs usage.
            </Trans>
          </li>
        </ul>
        <p>
          <Trans>
            Audiobooks you import are uploaded and kept on Folio’s server for you alone: only your account can play
            them. They’re deleted at once with the audiobook or your account, though a copy stays in the backups for a
            while, as below, so keep your own copy. A narrated EPUB’s audio is kept the same way, as an audiobook, with
            the timing of each sentence it reads and where that sentence is in your copy of the book; they go with the
            audiobook.
          </Trans>
        </p>
        <p>
          <Trans>
            If you have an audiobook transcribed, Folio keeps the transcript, every word with its time, to find where
            each sentence of the paired ebook is read and to answer what you ask in the player. It’s kept until you
            delete it on the audiobook’s page, or delete the audiobook or your account. The sentences it finds are kept
            with their times until then, or until you unpair the two books or delete the ebook.
          </Trans>
        </p>
        <p>
          <Trans>
            Signed in, Folio sets one cookie, which keeps you signed in. While you sign in with a two-step code or
            single sign-on, or link or confirm with single sign-on, another lasts up to 10 minutes, so that only your
            browser can finish what it started. Folio has no other cookies.
          </Trans>
        </p>
      </Part>

      <Part id="why" title={t`Why Folio keeps it`}>
        <p>
          <Trans>
            Folio keeps your account and what you add to it to run the service you asked for. It keeps sessions, sign-in
            attempts and the activity log to keep accounts safe and to stop abuse. It keeps records of legal notices
            because the law asks for them. Nothing is used for anything else.
          </Trans>
        </p>
      </Part>

      <Part id="notices" title={t`Legal notices`}>
        <p>
          <Trans>
            Folio doesn’t browse anyone’s library. To act on a copyright or other legal notice, the operator may search
            book titles and authors across accounts, and remove the book the notice names. Each search is recorded in
            the activity log with the search text and the reason, and each removal with the reason, the book’s title and
            its owner’s username. Those records are kept for a year, even if the account is deleted.
          </Trans>
        </p>
        <p>
          <Trans>
            The notice and the replies are kept as email for as long as they’re needed, and at most 3 years. If your
            book is removed, you’re told what was removed and why, and who sent the notice, unless the law forbids it.
          </Trans>
        </p>
      </Part>

      <Part id="who-else" title={t`Who else sees it`}>
        <p>
          <Trans>Resend sends Folio’s mail, so it receives your address and the message.</Trans>
        </p>
        <p>
          <Trans>
            When you use Ask the book, Explain, summaries, recaps, quizzes, flashcards, one of your saved prompts or
            Translate, the passages, your question, the prompt’s text and any highlights sent with it go to Anthropic,
            OpenAI or Google, whichever your chosen model is from, on your own API key and under your own agreement with
            that provider. Folio asks OpenAI and Google not to store them. Folio doesn’t log your questions or prompts.
            If you turn on keeping your conversations in Ask, Folio keeps them in your account, as said above, until you
            delete them or turn it off. Otherwise they stay in this browser.
          </Trans>
        </p>
        <p>
          <Trans>
            In a quiz, a blank you fill in is marked in your browser. When you press Check on a short answer, your
            answer, its question, the answer expected and the page the question came from go to that provider, or to
            your own endpoint if you use one, in the same way, on your own key. When you ask for a study guide, the
            questions you missed in the book, with your answers, go with the pages you’ve read.
          </Trans>
        </p>
        <p>
          <Trans>
            Ask in the audiobook player sends the same provider your question and the text of the book up to the moment
            you’re hearing, and nothing after it: the paired ebook’s, or the audiobook’s transcript when it has one. It
            never sends the audio.
          </Trans>
        </p>
        <p>
          <Trans>
            If you translate on this device, the text stays on your device. Your browser downloads its translation model
            from its maker (Google, for Chrome) the first time, and the text isn’t sent with it.
          </Trans>
        </p>
        <p>
          <Trans>
            When you ask about a GitHub repository, its list of files, its README, the file you have open and any other
            files the model asks to read go to that provider in the same way, on your own key, with your question.
          </Trans>
        </p>
        <p>
          <Trans>
            When you build X-Ray for a book, the text of the chapters you’ve read goes to that provider in the same way,
            on your own key, and so does the chapter you’re in, up to your page, if you add it. Nothing is sent until
            you press Build or Add. The index it makes is kept in your account until you delete it in the X-Ray tab, or
            delete the book or your account.
          </Trans>
        </p>
        <p>
          <Trans>
            When you read a note’s handwriting with AI, from the note’s own page, Folio’s server draws each page as an
            image and sends it to that provider in the same way, on your own key, as Ask sends passages, and sends the
            text of the note’s pages when you ask for a summary or flashcards. When you ask a question about the note,
            it sends the question, up to six questions you asked before it with their answers, and the text of the
            note’s pages. Folio keeps neither the question nor the answer. Nothing is sent until you press Read the
            handwriting, Read again, Summarise, Make flashcards or Ask. Folio keeps the text that comes back with the
            note, as said above, until you delete the page, the note or your account. A page’s text can be your own: you
            can correct it or type it yourself, which sends it to no provider, and Folio keeps it in the same way. It is
            then the text that a summary, flashcards or a question sends, and it goes with the page’s image if you have
            a page read again after changing it. What Folio stores of a note is still never an image.
          </Trans>
        </p>
        <p>
          <Trans>
            If you turn on article summaries on the Articles page, or press Summarise on an article there, the article’s
            title, site, language and text, and the names of your shelves, go to that provider in the same way, on your
            own key. With the setting on, that happens once for each article you save, from the save form, a feed, an
            emailed newsletter or the API, without asking again. It is off until you turn it on. Folio keeps the summary
            that comes back, the model’s name and the shelves it suggests with the article, until you delete the article
            or your account. An article goes on a suggested shelf only when you press it, or by itself, on shelves you
            already have, if you turn on filing there. Folio keeps which shelves your model put it on, so you can take
            it off.
          </Trans>
        </p>
        <p>
          <Trans>
            When you press Start on the Organise page, up to 100 of your books or articles on no shelf, or 250 of your
            highlights with no tag, go to that provider in the same way, on your own key, in short extracts. For a book:
            its title, author, language, description, chapter titles and the first lines of its text (an audiobook’s
            text isn’t sent, as it has none). For an article: its title, site and language, with its summary if it has
            one, or else its description and the first lines of its text. For a highlight: the passage, your note on it,
            and the book’s title and author. The names of your shelves, or the tags you use most, go with them. From a
            book’s own page, only that book goes. Nothing is sent until you press Start, or Continue on a run that
            stopped. Folio keeps the shelves and tags that come back, or that there were none, with the model’s name,
            your endpoint’s address if you use one, and how far the run got, for 30 days at most, or until you press
            Clear there or delete the book, the highlight or your account. Your activity log keeps that a request was
            made, with the model’s name, for a year. Nothing goes on a shelf or gets a tag until you accept it.
          </Trans>
        </p>
        <p>
          <Trans>
            If you choose your own endpoint instead, they go to the address you saved, with your key if you saved one.
            Folio doesn’t know how that service treats them: its own terms and privacy policy say.
          </Trans>
        </p>
        <p>
          <Trans>
            When you look up a book’s details or a word, Folio’s server asks other sites for the title and author, the
            ISBN or the word: Wiktionary or Wikipedia for a word, and for a book it asks Open Library, and Google Books
            too if this site is set up to use it. When a book or audiobook you import has an ISBN and lacks a cover, a
            description, a year, a publisher or a series, the server looks that ISBN up the same way to fill them in.
            Your IP address isn’t sent to them, except that your browser loads the covers a search of yours finds from
            Open Library or Google Books, which then see it.
          </Trans>
        </p>
        <p>
          <Trans>
            When you share or upload a book’s EPUB, as to a Kindle or Kobo, it goes from your device to the app or site
            you choose. Folio’s server sends nothing to Amazon, Kobo, Dropbox or Google.
          </Trans>
        </p>
        <p>
          <Trans>
            If you turn on looking up new books by title on My books, Folio’s server also looks up each new book or
            audiobook that has no ISBN, or whose ISBN isn’t found. It is off until you do. Then its title and author go
            to Open Library, and to Google Books too if this site is set up to use it, and for an audiobook the start of
            its title goes to LibriVox, whose covers come from archive.org. Folio keeps a match with its cover for you
            to check, until you answer or delete the book, so your browser asks no other site for it. Once you answer,
            its cover and description are your book’s or are deleted, and the rest of it is kept until you delete the
            book, so that you aren’t asked again.
          </Trans>
        </p>
        <p>
          <Trans>
            When you add or read a GitHub repository, Folio’s server asks GitHub for it: the names of the repository and
            of the files and folders you open. Your browser never asks GitHub, so GitHub doesn’t see you, except for the
            pictures from other sites you choose to show in a file, which your browser loads from those sites.
          </Trans>
        </p>
        <p>
          <Trans>
            When you search for a free public-domain book on My books, Folio’s server sends your search words to Project
            Gutenberg and fetches the book you choose, so Project Gutenberg sees Folio’s server, not you. Folio keeps
            neither the words nor the file. Your browser reads the file as it reads one you choose, and the book is kept
            only if you save it, as one of your private books.
          </Trans>
        </p>
        <p>
          <Trans>
            When you save an article, Folio’s server fetches the page and its pictures from the site, so the site sees
            Folio, not you. A script that saves one through the API can send the page itself, and then only its pictures
            are fetched. Folio keeps the article’s text, its pictures and its address as one of your private books,
            until you delete it.
          </Trans>
        </p>
        <p>
          <Trans>
            Read aloud uses your device’s voices, or the Folio voice if you download it, which speaks on your device.
            Online voices, which are labelled, send the text to their maker to be spoken. If you pick an ElevenLabs
            voice, Folio’s server sends ElevenLabs the sentence being read, with the sentences around it, on your own
            API key, under your own agreement with ElevenLabs. If you pick an OpenAI voice, the server sends OpenAI the
            sentence being read, on your own OpenAI key, under your own agreement with OpenAI. If you pick a voice of
            your own endpoint, the sentence goes to the address you saved, with your key if you saved one. Folio never
            picks one for you.
          </Trans>
        </p>
        <p>
          <Trans>
            When you have an audiobook transcribed, Folio’s server sends its audio, in short pieces, and its language to
            what you chose: OpenAI, on your own key and under your own agreement with OpenAI, or a transcription service
            set up by whoever runs this Folio. Nothing is sent until you press Transcribe, and nothing more once you
            press Stop, but for what is already on its way.
          </Trans>
        </p>
        <p>
          <Trans>
            If you save a Readwise access token, Folio’s server sends your highlights, their notes, and each book’s
            title and author to Readwise on that token, with when you made each highlight, its place in the book, a
            saved article’s address and a link back to the highlight in Folio. It sends the ones you have when you save
            the token, then each new or changed one shortly after. Readwise’s own terms then apply. Folio keeps how many
            it has sent and when, which is in your data’s download. Removing the token stops it; highlights already sent
            stay in Readwise until you delete them there.
          </Trans>
        </p>
        <p>
          <Trans>
            If you connect an app such as Claude, or give an AI agent an access token, what it asks Folio for goes to
            the company that runs the app: your books’ titles and places, passages it finds by searching, your
            highlights, notes’ titles and the text of their pages, flashcards and shelves, and the answers to questions
            it asks about a book. It gets only what it asks for while you use it, and that company’s own terms then
            apply. If you let it write, it can also save and change highlights, save articles, and make and fill
            shelves. Disconnecting it on your account page stops it; what it has already received stays with that
            company.
          </Trans>
        </p>
        <p>
          <Trans>
            If you add a webhook, Folio’s server sends the address you gave what you chose to send, within seconds, when
            you make, change or delete a highlight, or save an article. A highlight goes with its text, your note and
            tags, its book’s title, its place and a link to it in Folio; an article with its title, author, address and
            how far you’ve read; a deleted highlight only with its id and its book’s. What the service there does with
            them is up to it. If it doesn’t answer, Folio tries again for about two days, then stops until you resume.
            Folio keeps the address, its signing secret, encrypted, and for seven days a list of what was sent and
            whether it arrived, without the text. Removing the webhook stops it and deletes these; the activity log
            keeps which site it was for, for a year. Resetting your password pauses every webhook until you resume it.
          </Trans>
        </p>
        <p>
          <Trans>
            When you report an answer that AI wrote, by pressing Report under it and then Send, Folio emails the site’s
            contact the answer, the reason you chose, your comment if you wrote one, where in Folio the answer was and
            the name of the AI model you use. It doesn’t include your name, the book or your question. Resend carries
            it, as it carries Folio’s other mail. Folio doesn’t keep the report, only a line in the activity log, for a
            year, that you sent one, with its reason and where the answer was.
          </Trans>
        </p>
        <p>
          <Trans>
            Folio’s Android app opens this same site in the browser on your phone, so all of this page applies there
            too. The app collects nothing of its own. Google Play, if you install it from there, tells Folio’s operator
            how often it was installed and how often it crashed, in totals and in crash reports that don’t name anyone.
          </Trans>
        </p>
        <p>
          <Trans>
            If you ask by voice, your browser turns your speech into text. In Chrome and Firefox it does that on your
            device when it can. Otherwise, and only after you agree, your browser’s maker (Google, Apple or Microsoft)
            receives the audio to do it. Folio receives only the text, as if you had typed it. Answers are read aloud by
            your device. In a conversation the microphone opens again after each answer, until you end it, stay quiet or
            leave the page. It stays open while Folio thinks and answers only when speech is recognised on your device,
            so that you can interrupt by talking.
          </Trans>
        </p>
        <p>
          <Trans>
            Folio gives your data to no one else, unless the law requires it. Nothing is sold. There are no ads,
            analytics or trackers.
          </Trans>
        </p>
        <p>
          <Trans>Folio’s code is public, and your data isn’t part of it.</Trans>
        </p>
      </Part>

      <Part id="rights" title={t`Your choices and rights`}>
        <p>
          <Trans>
            From your{' '}
            <Link to="/account" className={legalLink} data-testid="privacy-account-link">
              account page
            </Link>{' '}
            you can download everything your account holds, change or remove your email address, add or remove passkeys,
            turn two-step sign-in on or off, link or unlink single sign-on, sign out other devices, and delete your
            account. Deleting it removes everything in it at once, except from the activity log: your account’s entries
            there stay, no longer linked to any account or naming you, and a record of the deletion with your username
            is added, each until it’s a year old. Folio’s logs keep what they recorded for their 14 days.
          </Trans>
        </p>
        <p>
          <Trans>
            How to delete your account, also when you can’t sign in, is on{' '}
            <Link to="/delete-account" className={legalLink} data-testid="privacy-delete-link">
              a page of its own
            </Link>
            .
          </Trans>
        </p>
        <p>
          <Trans>
            Every night, Folio makes an encrypted backup of its database and of the audiobooks you imported, to recover
            the site after a failure, not to bring back something you deleted. It keeps one a day for a week, one a week
            for a month and one a month for six months, and a second machine its operator owns keeps copies of these for
            up to two months more, so what you delete stays in the backups for up to eight months.
          </Trans>
        </p>
        <p>
          <Trans>You have the right to:</Trans>
        </p>
        <ul className="list-disc space-y-2 pl-6">
          <li>
            <Trans>get a copy of your data, which is the download on your account page;</Trans>
          </li>
          <li>
            <Trans>correct it, on your account page;</Trans>
          </li>
          <li>
            <Trans>delete it, by deleting your account;</Trans>
          </li>
          <li>
            <Trans>object to a use of your data, or ask Folio to restrict it, by writing to the contact below;</Trans>
          </li>
          <li>
            <Trans>complain to the data protection authority where you live.</Trans>
          </li>
        </ul>
      </Part>

      <Part id="children" title={t`Children`}>
        <p>
          <Trans>Folio isn’t meant for children under 16.</Trans>
        </p>
      </Part>

      <Part id="questions" title={t({ message: 'Questions', context: 'legal page' })}>
        <p>
          <Trans>
            Folio is run by Orhun Akkan. Questions about your data: <Contact contact={contact} />.
          </Trans>
        </p>
      </Part>
    </LegalPage>
  )
}
