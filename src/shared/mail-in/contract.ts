/** A message waiting on the server for the reader's browser: a newsletter to save as an article, or a book file. */
export interface MailItemView {
  id: string
  kind: 'newsletter' | 'file'
  subject: string
  sender: { name: string; address: string }
  /** Whether the sender's domain passed DMARC at the receiving server. An unverified one may be anyone. */
  senderVerified: boolean
  receivedAt: string
  bytes: number
  /** The attached file's name; null for a newsletter. */
  fileName: string | null
}

/** What opening a waiting newsletter answers: the page the article saver reads, with the message's subject and sender. */
export interface MailOpen {
  fetch: string
  finalUrl: string
  html: string
  subject: string
  sender: { name: string; address: string }
}

/** What an item whose sender wasn't verified is marked with, on Articles and My books. */
export const SENDER_NOT_VERIFIED = 'Sender not verified'
