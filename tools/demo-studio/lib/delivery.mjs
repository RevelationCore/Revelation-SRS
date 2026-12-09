export const DELIVERY_STYLES = ['natural', 'conversational', 'calm', 'energetic'];
export function validateDelivery(character) {
  if (character.deliveryStyle !== undefined && !DELIVERY_STYLES.includes(character.deliveryStyle)) throw new Error('Choose a supported delivery style.');
  if (character.deliverySpeed !== undefined && (!Number.isFinite(character.deliverySpeed) || character.deliverySpeed < .7 || character.deliverySpeed > 1.2)) throw new Error('Voice pace must be between 0.7 and 1.2.');
  if (character.deliveryInstructions !== undefined && (typeof character.deliveryInstructions !== 'string' || character.deliveryInstructions.length > 1000)) throw new Error('Delivery instructions must be text of at most 1,000 characters.');
}
export function deliveryConfig(character, mode, provider) {
  validateDelivery(character);
  const style = character.deliveryStyle ?? 'natural';
  const speed = character.deliverySpeed ?? 1;
  const notes = character.deliveryInstructions?.trim() ?? '';
  if (notes && !(mode === 'provider' && provider === 'openai')) throw new Error('Free-form delivery instructions require OpenAI. Clear the instructions and use style and pace for ElevenLabs, or pace for local voices.');
  const directions = { natural: 'Speak naturally and clearly.', conversational: 'Speak warmly and conversationally, as if explaining this to a colleague.', calm: 'Speak calmly and reassuringly, with a measured delivery.', energetic: 'Speak with friendly enthusiasm and lively emphasis, without shouting.' };
  // ElevenLabs stability controls consistency/variation; this is a preset, not a text prompt.
  const stability = { natural: .5, conversational: .4, calm: .75, energetic: .3 }[style];
  return { instructions: `${directions[style]}${notes ? ` ${notes}` : ''}`, speed, voiceSettings: { stability, similarity_boost: .75, speed }, localRate: Math.round(150 * speed) };
}
