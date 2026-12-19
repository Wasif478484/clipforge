import type { ToasterProps } from 'sonner';
import { Toaster as Sonner } from 'sonner';

function Toaster(props: ToasterProps) {
  return (
    <Sonner
      theme="dark"
      position="bottom-center"
      toastOptions={{
        style: {
          background: 'var(--surface-4)',
          border: '1px solid var(--hairline-strong)',
          color: 'var(--ink)',
          fontSize: '12.5px',
          fontWeight: 600,
          borderRadius: 'var(--r-md)',
        },
      }}
      {...props}
    />
  );
}

export { Toaster };
