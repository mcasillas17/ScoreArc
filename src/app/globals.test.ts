import { readFileSync } from 'node:fs';
import postcss, { type Rule } from 'postcss';
import { describe, expect, it } from 'vitest';

const stylesheet = postcss.parse(readFileSync('src/app/globals.css', 'utf8'));

function maxWidthMediaApplies(rule: Rule, viewportWidth: number, coarsePointer = false): boolean {
  const parent = rule.parent;
  if (!parent || parent.type !== 'atrule') return true;
  const mediaRule = parent as unknown as { name: string; params: string };
  if (mediaRule.name !== 'media') return true;
  if (mediaRule.params === '(pointer: coarse)') return coarsePointer;
  const maxWidth = mediaRule.params.match(/^\(max-width:\s*(\d+)px\)$/);
  return Boolean(maxWidth && viewportWidth <= Number(maxWidth[1]));
}

function cascadeSimpleClassProperty(
  classNames: string[],
  property: string,
  viewportWidth: number,
  coarsePointer = false,
): string | undefined {
  const targetClasses = new Set(classNames);
  let winner: { specificity: number; order: number; value: string } | undefined;
  let order = 0;

  stylesheet.walkRules((rule) => {
    order += 1;
    if (!maxWidthMediaApplies(rule, viewportWidth, coarsePointer)) return;

    for (const selector of rule.selectors) {
      const simpleClasses = selector.trim().match(/^((?:\.[a-z0-9_-]+)+)$/i)?.[1]
        .split('.')
        .filter(Boolean);
      if (!simpleClasses || !simpleClasses.every((name) => targetClasses.has(name))) continue;

      const declaration = rule.nodes.find(
        (node) => node.type === 'decl' && node.prop === property,
      );
      if (!declaration || declaration.type !== 'decl') continue;

      const candidate = { specificity: simpleClasses.length, order, value: declaration.value };
      if (
        !winner ||
        candidate.specificity > winner.specificity ||
        (candidate.specificity === winner.specificity && candidate.order > winner.order)
      ) {
        winner = candidate;
      }
    }
  });

  return winner?.value;
}

function selectorProperty(
  selector: string,
  property: string,
  viewportWidth: number,
): string | undefined {
  let value: string | undefined;
  stylesheet.walkRules((rule) => {
    if (!maxWidthMediaApplies(rule, viewportWidth) || !rule.selectors.includes(selector)) return;
    const declaration = rule.nodes.find(
      (node) => node.type === 'decl' && node.prop === property,
    );
    if (declaration?.type === 'decl') value = declaration.value;
  });
  return value;
}

describe('responsive competition main layout', () => {
  it.each([360, 768])(
    'does not add a second sidebar offset to specialized pages at %ipx',
    (viewportWidth) => {
      for (const classes of [['main', 'tm'], ['main', 'tsp']]) {
        expect(cascadeSimpleClassProperty(classes, 'margin-left', viewportWidth)).toBe('0');
      }
    },
  );

  it('does not add a desktop sidebar offset to specialized pages', () => {
    for (const classes of [['main', 'tm'], ['main', 'tsp']]) {
      expect(cascadeSimpleClassProperty(classes, 'margin-left', 1280)).not.toBe(
        'var(--sidebar-w)',
      );
    }
  });

  it('keeps the sidebar offset on the shared shell only', () => {
    expect(cascadeSimpleClassProperty(['app-content'], 'margin-left', 1280)).toBe(
      'var(--sidebar-w)',
    );
    expect(cascadeSimpleClassProperty(['app-content'], 'margin-left', 760)).toBe('0');
  });

  it('uses compact spacing through the narrow-page breakpoint', () => {
    for (const viewportWidth of [360, 768]) {
      expect(cascadeSimpleClassProperty(['main', 'tm'], 'padding', viewportWidth)).toBe(
        '24px 16px calc(84px + env(safe-area-inset-bottom))',
      );
    }
    expect(cascadeSimpleClassProperty(['main', 'tm'], 'padding', 1280)).toBe(
      '36px 36px 56px',
    );
  });

  it('keeps squad overflow inside its own scroll container', () => {
    expect(cascadeSimpleClassProperty(['sq-wrap'], 'overflow-x', 360)).toBe('auto');
  });

  it('keeps the phone masthead sticky without showing two navigations', () => {
    expect(selectorProperty('html', 'overflow-x', 360)).toBe('clip');
    expect(selectorProperty('body', 'overflow-x', 360)).toBe('clip');
    expect(selectorProperty('.sn', 'position', 360)).toBe('sticky');
    expect(selectorProperty('.sn-tabs', 'position', 360)).toBe('fixed');
    // The desktop tab row carries the same sections as the bar.
    expect(selectorProperty('.sn-sections', 'display', 360)).toBe('none');
  });
});

describe('radial bracket round labels', () => {
  // The markers are HTML over the square frame, sized in CSS px against the
  // frame's own width (cqw), not SVG user units that shrink with the viewBox.
  // A 1280x700 desktop makes the frame 500px; a 1280x600 one makes it 400px.
  function declared(selector: string, property: string): string {
    let value = '';
    stylesheet.walkRules(selector, (rule) => {
      const declaration = rule.nodes.find((n) => n.type === 'decl' && n.prop === property);
      if (declaration?.type === 'decl') value = declaration.value;
    });
    return value;
  }

  function renderedFontSize(frameWidth: number): number {
    const value = declared('.bracket-round-label', 'font-size');
    const capped = value.match(/^min\(([\d.]+)px,\s*([\d.]+)cqw\)$/);
    if (capped) return Math.min(Number(capped[1]), (Number(capped[2]) * frameWidth) / 100);
    const fixed = value.match(/^([\d.]+)px$/);
    if (fixed) return Number(fixed[1]);
    throw new Error(`unsupported round label font-size: ${value}`);
  }

  it('renders at 12px or more at every desktop frame width, short windows included', () => {
    for (let frameWidth = 400; frameWidth <= 820; frameWidth += 10) {
      expect(renderedFontSize(frameWidth)).toBeGreaterThanOrEqual(12);
    }
    expect(renderedFontSize(500)).toBe(12);
  });

  it('measures cqw against the frame that wraps the SVG', () => {
    expect(declared('.bracket-frame', 'container')).toBe('bracket-frame / inline-size');
    expect(declared('.bracket-frame', 'position')).toBe('relative');
    expect(declared('.bracket-round-labels', 'pointer-events')).toBe('none');
  });
});

describe('bracket disc reduced motion', () => {
  it('stops every disc transition, including the focus preview ones', () => {
    const animated = new Set<string>();
    const stopped = new Set<string>();
    stylesheet.walkRules((rule) => {
      const transition = rule.nodes.find((n) => n.type === 'decl' && n.prop === 'transition');
      if (transition?.type !== 'decl') return;
      const inReducedMotion = (rule.parent as unknown as { params?: string })?.params
        === '(prefers-reduced-motion: reduce)';
      for (const selector of rule.selectors) {
        const disc = selector.trim().match(/^\.(bracket-disc--[a-z]+)$/)?.[1];
        if (!disc) continue;
        if (!inReducedMotion) animated.add(disc);
        else if (transition.value === 'none') stopped.add(disc);
      }
    });
    // Focused roundels inherit the clickable disc's filter transition.
    expect([...animated, 'bracket-disc--focused'].filter((d) => !stopped.has(d))).toEqual([]);
  });
});

describe('team performance tap targets', () => {
  const TAP_TARGET = 44;
  const PHONE = 360;
  const px = (value: string | undefined) => Number(value?.match(/^(\d+(?:\.\d+)?)px$/)?.[1] ?? 0);

  // The box a control is guaranteed: the larger of its size and its minimum.
  function guaranteed(classNames: string[], axis: 'width' | 'height'): number {
    return Math.max(
      px(cascadeSimpleClassProperty(classNames, axis, PHONE)),
      px(cascadeSimpleClassProperty(classNames, `min-${axis}`, PHONE)),
    );
  }

  it.each([
    ['form chip', 'width', ['tm-chip', 'tp-form-button']],
    ['form chip', 'height', ['tm-chip', 'tp-form-button']],
    ['next-match chip', 'width', ['tm-chip', 'tp-form-button', 'tp-next-chip']],
    ['next-match chip', 'height', ['tm-chip', 'tp-form-button', 'tp-next-chip']],
    ['next-match link', 'height', ['tp-next']],
    ['retry button', 'width', ['tp-retry']],
    ['retry button', 'height', ['tp-retry']],
  ] as const)('keeps the %s at least 44px in %s', (_name, axis, classNames) => {
    expect(guaranteed([...classNames], axis)).toBeGreaterThanOrEqual(TAP_TARGET);
  });

  it('fits five chips and the next-match chip in a 360px phone column, and wraps below it', () => {
    const gap = px(selectorProperty('.tm-form', 'gap', PHONE));
    const row = 5 * guaranteed(['tm-chip', 'tp-form-button'], 'width')
      + guaranteed(['tm-chip', 'tp-form-button', 'tp-next-chip'], 'width')
      + 5 * gap;
    expect(row).toBeLessThanOrEqual(PHONE - 40);
    expect(selectorProperty('.tp .tm-form', 'flex-wrap', PHONE)).toBe('wrap');
  });
});

describe('touch tap targets', () => {
  const px = (value: string | undefined) => Number(value?.match(/^(\d+(?:\.\d+)?)px$/)?.[1] ?? 0);

  // A touch tablet is wider than every max-width phone bump, so the coarse-pointer rule alone must do it.
  it.each([
    ['leading-scorers competition pill', ['dg-pick']],
    ['leading-scorers fold-away toggle', ['dg-pick', 'dg-pick-more']],
    ['bracket replay button', ['bracket-replay-btn']],
  ] as const)('keeps the %s at least 44px on a coarse pointer at tablet width', (_name, classNames) => {
    expect(px(cascadeSimpleClassProperty([...classNames], 'min-height', 1024, true))).toBeGreaterThanOrEqual(44);
  });
});

describe('frosted glass backdrop-filter', () => {
  it('authors backdrop-filter unprefixed so LightningCSS emits both standard and -webkit- rules', () => {
    const prefixed: string[] = [];
    const standard: string[] = [];
    stylesheet.walkDecls((decl) => {
      if (decl.prop === '-webkit-backdrop-filter') prefixed.push(`${decl.source?.start?.line}:${decl.value}`);
      if (decl.prop === 'backdrop-filter') standard.push(`${decl.source?.start?.line}:${decl.value}`);
    });
    expect(standard.length).toBeGreaterThanOrEqual(8);
    expect(prefixed).toEqual([]);
  });
});

describe('mobile masthead quick jump', () => {
  const PHONE = 360;

  it('keeps the quick-jump trigger visible and 44x44 in the phone masthead while hiding desktop rail items', () => {
    expect(selectorProperty('.sn-site', 'display', PHONE)).not.toBe('none');
    expect(selectorProperty('.sn-site .sn-item', 'display', PHONE)).toBe('none');
    expect(selectorProperty('.sn-quick', 'display', PHONE)).toBe('flex');
    expect(selectorProperty('.sn-quick', 'width', PHONE)).toBe('44px');
    expect(selectorProperty('.sn-quick', 'height', PHONE)).toBe('44px');
  });
});

describe('bracket replay bar reservation', () => {
  const px = (value: string | undefined) => Number(value?.match(/^(\d+(?:\.\d+)?)px$/)?.[1] ?? 0);

  it('reserves the replay bar height before hydration and hides it under reduced motion', () => {
    expect(px(selectorProperty('.bracket-replay-bar', 'min-height', 1280))).toBeGreaterThanOrEqual(36);
    expect(px(selectorProperty('.bracket-replay-bar', 'min-height', 360))).toBeGreaterThanOrEqual(44);
    expect(px(cascadeSimpleClassProperty(['bracket-replay-bar'], 'min-height', 1024, true))).toBeGreaterThanOrEqual(44);

    let reducedMotionHidesBar = false;
    stylesheet.walkRules((rule) => {
      const inReducedMotion = (rule.parent as unknown as { params?: string })?.params
        === '(prefers-reduced-motion: reduce)';
      if (!inReducedMotion) return;
      if (!rule.selectors.some((s) => s.trim() === '.bracket-replay-bar')) return;
      if (rule.nodes.some((n) => n.type === 'decl' && n.prop === 'display' && n.value === 'none')) {
        reducedMotionHidesBar = true;
      }
    });
    expect(reducedMotionHidesBar).toBe(true);
  });
});
