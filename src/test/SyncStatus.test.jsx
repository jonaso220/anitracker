import { expect, it, vi } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import SyncStatus, { PENDING_GRACE_MS } from '../components/SyncStatus';
it.each([['synced', 'Sincronizado'], ['pending', 'Cambios pendientes']])('keeps %s as a screen-reader status without taking a row', (status, label) => {
  const { container } = render(<SyncStatus status={status} />);
  expect(screen.getByRole('status')).toHaveTextContent(label);
  expect(container.querySelector('.sync-status')).toBeNull();
  expect(screen.queryByRole('button')).toBeNull();
});
it('shows the bar when offline', () => {
  const { container } = render(<SyncStatus status="offline" />);
  expect(screen.getByRole('status')).toHaveTextContent('Sin conexión');
  expect(container.querySelector('.sync-status-offline')).not.toBeNull();
});
it('offers a retry right away when a save failed', () => {
  const onRetry = vi.fn();
  render(<SyncStatus status="pending" error onRetry={onRetry} />);
  fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
  expect(onRetry).toHaveBeenCalledOnce();
});
it('surfaces pending changes only when they do not settle, and hides again once synced', () => {
  vi.useFakeTimers();
  try {
    const { container, rerender } = render(<SyncStatus status="pending" />);
    act(() => { vi.advanceTimersByTime(PENDING_GRACE_MS - 1); });
    expect(container.querySelector('.sync-status')).toBeNull();
    act(() => { vi.advanceTimersByTime(1); });
    expect(container.querySelector('.sync-status-pending')).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Reintentar' })).toBeInTheDocument();
    rerender(<SyncStatus status="synced" />);
    expect(container.querySelector('.sync-status')).toBeNull();
    // Un pendiente nuevo vuelve a esperar el plazo completo.
    rerender(<SyncStatus status="pending" />);
    expect(container.querySelector('.sync-status')).toBeNull();
  } finally {
    vi.useRealTimers();
  }
});
it('shows both conflicting values, explains preservation, and passes an explicit choice', () => {
  const onResolve = vi.fn(), onDownload = vi.fn();
  render(<SyncStatus status="conflict" conflict={{ conflicts: [{ key: 'w|1', field: 'currentEp', label: 'Ficción', local: 2, cloud: 3 }], storageError: true }} onResolve={onResolve} onDownload={onDownload} />);
  fireEvent.click(screen.getByRole('button', { name: 'Revisar diferencias' }));
  expect(screen.getByRole('region', { name: 'Resolver diferencias entre dispositivos' })).toHaveTextContent('Ficción · Episodio');
  expect(screen.getByText('2')).toBeInTheDocument(); expect(screen.getByText('3')).toBeInTheDocument();
  expect(screen.getByRole('alert')).toHaveTextContent('sincronización sigue pausada');
  fireEvent.click(screen.getByRole('button', { name: 'Descargar ambas versiones' }));
  expect(onDownload).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole('button', { name: 'Usar nube en las diferencias' }));
  expect(onResolve).toHaveBeenCalledWith('cloud');
});
it('explains that sync is paused until the app is updated', () => {
  render(<SyncStatus status="update-required" />);
  expect(screen.getByRole('status')).toHaveTextContent('Sincronización pausada');
  expect(screen.getByText(/Actualizá la app para seguir sincronizando/)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Reintentar' })).toBeNull();
});
