import type { ModelProfile } from '../config';
import type { ModelCaps } from '../types';
import { nativeStrategy } from './native';
import type { ToolCallStrategy } from './types';
import { xmlStrategy } from './xml';

/** The user's choice wins; "auto" follows what the model can do. */
export function selectStrategy(
  preference: ModelProfile['toolStrategy'],
  caps: ModelCaps,
): ToolCallStrategy {
  const native = preference === 'auto' ? caps.nativeTools : preference === 'native';
  return native ? nativeStrategy : xmlStrategy;
}
