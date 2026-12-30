
import type { ComponentFixture } from '@angular/core/testing';
import axe from 'axe-core';

export async function expectNoAxeViolations(fixture: ComponentFixture<unknown>): Promise<void> {
  const results = await axe.run(fixture.nativeElement as HTMLElement, {
    rules: { 'color-contrast': { enabled: false } },
  });
  const summary = results.violations
    .map((v) => {
      const targets = v.nodes
        .map((node) => node.target.join(' > '))
        .slice(0, 3)
        .join('; ');
      return `${v.id}: ${v.help}${targets ? ` (${targets})` : ''}`;
    })
    .join('\n');
  expect(summary).toBe('');
}


