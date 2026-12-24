/** The place of the search results. Another session builds them here; see "Clean places" in web/README.md. */
export function Results({ text }: { text: string }) {
  return <div className="empty"><div><h2>{text.trim() ? 'Search is not built yet' : 'Search your mail'}</h2><p>{text.trim() ? 'The results will stand here.' : 'Search names, words and files.'}</p></div></div>;
}
