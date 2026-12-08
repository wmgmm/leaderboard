/**
 * A prompt with its [bracket] in bold: the bracket is the only part to change,
 * so it should be the part the eye lands on. Same rule as the try-it page.
 */
export function PromptText({ text, bold = [] }: { text: string; bold?: string[] }) {
  const phrases = bold.map(b => b.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const pattern = new RegExp('(' + ['\\[[^\\]]*\\]', ...phrases].join('|') + ')');
  return (
    <>
      {text.split(pattern).filter(Boolean).map((part, i) =>
        part.startsWith('[')
          ? <strong key={i} style={{ color: 'var(--apple-blue-dark)', fontWeight: 700 }}>{part}</strong>
          : bold.includes(part)
            ? <strong key={i} style={{ fontWeight: 700 }}>{part}</strong> // a stressed phrase: bold, but not the blue of the part to swap
            : part
      )}
    </>
  );
}

/**
 * Things the bracket could be, as small tags on one row. A tag that would not fit on
 * the row is left out rather than wrapped, so the row never breaks in two. On a narrow
 * card the "upload" tag gets a row of its own: beside an example it did not fit, and was
 * dropped from most cards that need a file uploaded first.
 */
export function Examples({ items, upload }: { items: string[]; upload?: { icon: 'photo' | 'file' | 'sheet' | 'mic'; text: string } | null }) {
  if (items.length === 0 && !upload) return null;
  return (
    <div className="flex flex-col gap-1.5">
    {/* The label sits in the row's left margin, not in the row: a first tag too wide to share
        the line with it is shortened with "..." where it stands, never pushed down and cut. */}
    {(items.length > 0 || upload) && (
    <div className={`relative flex flex-wrap items-center gap-x-1.5 gap-y-3 overflow-hidden pl-[84px] ${items.length === 0 ? 'max-md:hidden' : ''}`} style={{ maxHeight: '2rem' }}>
      <span className="absolute left-0 top-0 text-[10px] font-bold uppercase tracking-widest leading-[1.5rem] md:leading-[1.75rem]" style={{ color: 'var(--text-tertiary)' }}>
        Or swap in
      </span>
      {items.map(item => (
        <span
          key={item}
          className="text-xs md:text-sm px-3 py-1 rounded-full whitespace-nowrap max-w-full truncate"
          style={{ background: 'var(--bg-page)', color: 'var(--text-primary)' }}
        >
          {item}
        </span>
      ))}
      {/* "or upload a photo": the last tag on the row, outlined, with an icon */}
      {upload && (
        <span
          className="max-md:hidden text-xs md:text-sm px-3 py-1 rounded-full whitespace-nowrap max-w-full truncate"
          style={{ color: 'var(--text-primary)', border: '1px solid var(--border)' }}
        >
          <span aria-hidden="true">{({ photo: '📷', file: '📎', sheet: '📊', mic: '🎤' })[upload.icon]}</span>{' '}
          {upload.text.charAt(0).toLowerCase() + upload.text.slice(1)}
        </span>
      )}
    </div>
    )}
    {upload && (
      <span
        // It may take two lines: an instruction such as "Upload the notes first" must not be cut short.
        className="md:hidden self-start text-xs px-3 py-1 rounded-2xl max-w-full"
        style={{ color: 'var(--text-primary)', border: '1px solid var(--border)' }}
      >
        <span aria-hidden="true">{({ photo: '📷', file: '📎', sheet: '📊', mic: '🎤' })[upload.icon]}</span>{' '}
        {upload.text}
      </span>
    )}
    </div>
  );
}
