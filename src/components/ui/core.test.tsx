import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { Button } from './button';
import { Switch } from './switch';

describe('ui primitives', () => {
  it('button applies the ghost variant and size', () => {
    render(<Button variant="ghost" size="sm">Undo</Button>);
    const el = screen.getByRole('button', { name: 'Undo' });
    expect(el.className).toContain('bg-surface-2');
    expect(el.className).toContain('h-8');
  });

  it('switch reports toggles', () => {
    const onCheckedChange = vi.fn();
    render(<Switch aria-label="Snap" checked={false} onCheckedChange={onCheckedChange} />);
    fireEvent.click(screen.getByRole('switch', { name: 'Snap' }));
    expect(onCheckedChange).toHaveBeenCalledWith(true);
  });
});
