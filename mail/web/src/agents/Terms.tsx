/** Said where an AI is about to read a mailbox that is connected over the page of Google: when an agent gets a key for it, and before Defty is asked. The person decides. */
import { ExternalLink } from 'lucide-react';
import './agents.css';

/** The terms of Google for programs that an assistant drives. They speak of Google's own API, which a mailbox of this kind uses. */
const GOOGLE = 'https://workspace.google.com/terms/ai-tools/';
export const Terms = ({ id }: { id?: string }) => <p id={id} className="agent-terms small-text">From 1 February 2027 <a className="text-link" href={GOOGLE} target="_blank" rel="noopener noreferrer">Google’s terms<ExternalLink size={11} aria-hidden="true" /></a> let agents into this mailbox only through Google’s own tools, or when an admin of your Google Workspace has certified this server. Connected with an app password it would not use Google’s API, and Google has not said yet whether its terms cover that.</p>;
