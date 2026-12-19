import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from './dialog';
import { Tabs, TabsList, TabsTrigger } from './tabs';

describe('overlay primitives', () => {
  it('dialog opens from its trigger', () => {
    render(
      <Dialog>
        <DialogTrigger>Open export</DialogTrigger>
        <DialogContent><DialogTitle>Export video</DialogTitle></DialogContent>
      </Dialog>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open export' }));
    expect(screen.getByRole('dialog', { name: 'Export video' })).toBeInTheDocument();
  });

  it('tabs mark the clicked tab selected', () => {
    render(
      <Tabs defaultValue="transform">
        <TabsList>
          <TabsTrigger value="transform">Transform</TabsTrigger>
          <TabsTrigger value="audio">Audio</TabsTrigger>
        </TabsList>
      </Tabs>,
    );
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Audio' }), { button: 0 });
    expect(screen.getByRole('tab', { name: 'Audio' })).toHaveAttribute('aria-selected', 'true');
  });
});
