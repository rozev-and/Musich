import { useStore } from '../store'
import { DotText } from './DotText'

export function HeadingText({ text, size, interfaceFont }: { text: string; size: number; interfaceFont?: boolean }) {
  const headings = useStore((s) => interfaceFont ?? s.ui.fontHeadings)
  return headings
    ? <span className="block min-w-0 truncate font-sans leading-none font-semibold" style={{ fontSize: Math.round(size * .8) }}>{text}</span>
    : <DotText text={text} size={size} trimTop />
}
