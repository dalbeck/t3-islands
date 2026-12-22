import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const css = readFileSync(new URL('./islands.css', import.meta.url), 'utf8')
const conversation = css.split('/* Conversation.')[1].split('[data-slot="dialog-popup"]')[0]

test('timeline styling leaves grouped message ends and code actions native', () => {
  assert.match(conversation, /@media \(forced-colors: none\)\s*\{\s*\[data-chat-canvas\] \[data-timeline-root\] \{/)
  assert.match(conversation, /\[data-message-role="assistant"\] \{\s*padding-block-start:/)
  const bubble = conversation.match(/\[data-user-message-bubble\] \{([^}]+)\}/)[1]
  assert.doesNotMatch(bubble, /border-radius:|border-\w+-end-radius:|padding/)
  assert.match(conversation, /\[data-message-role\] \.chat-markdown-codeblock \{[^{}]*> \.chat-markdown-codeblock-header \{[^}]*var\(--font-mono\)/)
  assert.match(conversation, /\[data-work-entry-id\]:has\(> \[aria-expanded="true"\], [^{]+\) \{[^}]*var\(--islands-inset\)/)
})

test('the chat composer uses the native contrast and focus layers', () => {
  assert.match(conversation, /\[data-chat-composer-stack\] \[data-slot="composer-shell"\] \{[^{}]*--chat-composer-outline: var\(--islands-edge\);\s*&:focus-within \{\s*--chat-composer-outline: var\(--ring\)/)
  assert.doesNotMatch(conversation, /--chat-composer-contrast-outline|!important|#[0-9a-f]{3}/i)
})

test('conversation overrides stay small and preserve scrolling, selection and controls', () => {
  assert.ok(conversation.length < 2200)
  assert.doesNotMatch(conversation, /\b(?:button|textarea|pre|contenteditable|data-right-panel|data-thread-details)\b/)
  assert.doesNotMatch(conversation, /^\s*(?:overflow[\w-]*|display|position|height|width|outline|pointer-events|user-select|white-space|visibility):/m)
})
