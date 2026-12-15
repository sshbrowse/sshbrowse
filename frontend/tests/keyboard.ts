export function keyboardEvent({ type = "keydown", key = "Enter", ...keys }: Partial<KeyboardEvent> = {}) {
  return Object.assign(new Event(type, { cancelable: true }), {
    key, code: "", keyCode: key === "Enter" ? 13 : 0,
    shiftKey: false, ctrlKey: false, altKey: false, metaKey: false,
    isComposing: false, repeat: false,
    ...keys,
  }) as KeyboardEvent;
}
