import type { LineJudgeCallResult } from '@aeroshuttle/shared';

export const FORBIDDEN_TOUCH_PATTERNS: readonly RegExp[] = [
  /\[(?:W|A|S|D|Shift|Space|Q|E|F|X|C|H|V|G|N|B|R|P|M|O|T|1|2|3)\]/i,
  /\b(?:WASD|Shift|Space|LMB|RMB|MMB)\b/i,
  /左鍵|中鍵|右鍵/,
  /按\s*[WADSQEFXCHVGNBRPMOT123]\b/,
];

export function stripKeyboardShortcuts(text: string): string {
  let out = text
    .replace(/\[(?:W|A|S|D|Shift|Space|Q|E|F|X|C|H|V|G|N|B|R|P|M|O|T|1|2|3)\]/gi, '')
    .replace(/\b(?:WASD|Shift|Space|LMB|RMB|MMB)\b/gi, '')
    .replace(/(?:按|按下|點擊)?\s*(?:滑鼠)?(?:左鍵|中鍵|右鍵)/g, '點擊按鈕')
    .replace(/\(\s*\)|（\s*）/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (!out) {
    out = '觸控操作中';
  }
  return out;
}

export function formatUiText(desktopText: string, touchText: string, isTouch: boolean): string {
  if (!isTouch) return desktopText;
  return stripKeyboardShortcuts(touchText);
}

export function containsForbiddenTouchText(text: string): boolean {
  return FORBIDDEN_TOUCH_PATTERNS.some((re) => re.test(text));
}

export function formatStageStatus(
  phase: string,
  isMyServe: boolean,
  serviceCourt: 'RIGHT' | 'LEFT',
  lastLineCall: Pick<LineJudgeCallResult, 'calledInBounds'> | null,
  _isTouch: boolean,
): string | null {
  if (phase === 'IN_RALLY') {
    return null;
  }
  if (phase === 'SERVE_READY') {
    const sideLabel = serviceCourt === 'RIGHT' ? '右區' : '左區';
    return isMyServe ? `我方發球·${sideLabel}` : `對手發球·${sideLabel}`;
  }
  if (phase === 'CHALLENGE_WINDOW' || phase === 'CHALLENGE_REPLAY' || phase === 'HAWKEYE_REPLAY') {
    if (phase === 'CHALLENGE_REPLAY' || phase === 'HAWKEYE_REPLAY') {
      return '鷹眼重播中';
    }
    if (lastLineCall) {
      return lastLineCall.calledInBounds ? '司線：界內' : '司線：界外';
    }
    return '鷹眼可挑戰';
  }
  if (phase === 'INTERVAL') {
    return '技術暫停';
  }
  if (phase === 'CHANGE_ENDS') {
    return '交換場地';
  }
  if (phase === 'BETWEEN_GAMES') {
    return '局間休息';
  }
  if (phase === 'MATCH_OVER') {
    return '比賽結束';
  }
  if (phase === 'GAME_END_SUMMARY') {
    return '單局結束';
  }
  if (phase === 'POINT_SCORED') {
    return null;
  }
  return null;
}
