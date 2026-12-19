import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Marquee } from './marquee';

describe('Marquee', () => {
  it('renders its items twice for a seamless loop', () => {
    render(<Marquee items={['Captions', 'Keyframes']} />);
    expect(screen.getAllByText('Captions')).toHaveLength(2);
  });
});
