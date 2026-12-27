const modalStack: (() => void)[] = []

export function registerModal(close: () => void) {
  modalStack.push(close)
  return () => {
    const index = modalStack.lastIndexOf(close)
    if (index >= 0) modalStack.splice(index, 1)
  }
}

export function closeTopModal(): boolean {
  const close = modalStack.at(-1)
  if (!close) return false
  close()
  return true
}
