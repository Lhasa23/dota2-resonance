import { act, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Modal } from './Modal';

function FormHarness({ tick, onClose }: { tick: number; onClose: () => void }) {
  return (
    <Modal
      open
      onClose={onClose}
      title={`编辑事件 ${tick}`}
      footer={
        <button type="button" onClick={onClose}>
          保存
        </button>
      }
    >
      <input data-autofocus placeholder="标题" />
      <input placeholder="备注" />
    </Modal>
  );
}

function StatefulModal() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        打开
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title="焦点测试">
        <input placeholder="字段" />
      </Modal>
    </>
  );
}

afterEach(() => {
  vi.useRealTimers();
});

describe('Modal focus lifecycle', () => {
  it('keeps focus on the field being edited when the parent rerenders with a new onClose', () => {
    vi.useFakeTimers();
    const { rerender } = render(<FormHarness tick={0} onClose={() => undefined} />);
    act(() => {
      vi.advanceTimersByTime(50);
    });
    const title = screen.getByPlaceholderText('标题');
    const note = screen.getByPlaceholderText('备注');
    expect(title).toHaveFocus();

    note.focus();
    fireEvent.change(note, { target: { value: '叫队友一起打' } });
    expect(note).toHaveFocus();

    // A game-clock tick causes App to rerender and pass a fresh closure.
    rerender(<FormHarness tick={1} onClose={() => undefined} />);
    act(() => {
      vi.advanceTimersByTime(100);
    });

    expect(note).toHaveFocus();
    expect(note).toHaveValue('叫队友一起打');
  });

  it('uses the latest onClose for Escape and keeps the body locked while open', () => {
    vi.useFakeTimers();
    const first = vi.fn();
    const second = vi.fn();
    const { rerender } = render(<FormHarness tick={0} onClose={first} />);
    expect(document.body.style.overflow).toBe('hidden');
    rerender(<FormHarness tick={1} onClose={second} />);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(second).toHaveBeenCalledTimes(1);
    expect(first).not.toHaveBeenCalled();
    expect(document.body.style.overflow).toBe('hidden');
  });

  it('traps Tab and Shift+Tab inside the dialog', () => {
    vi.useFakeTimers();
    render(<FormHarness tick={0} onClose={() => undefined} />);
    act(() => {
      vi.advanceTimersByTime(50);
    });
    const close = screen.getByRole('button', { name: '关闭' });
    const save = screen.getByRole('button', { name: '保存' });

    save.focus();
    fireEvent.keyDown(save, { key: 'Tab' });
    expect(close).toHaveFocus();

    close.focus();
    fireEvent.keyDown(close, { key: 'Tab', shiftKey: true });
    expect(save).toHaveFocus();
  });

  it('restores focus to the trigger and unlocks body scrolling when closed', () => {
    vi.useFakeTimers();
    render(<StatefulModal />);
    const trigger = screen.getByRole('button', { name: '打开' });
    trigger.focus();
    fireEvent.click(trigger);
    expect(document.body.style.overflow).toBe('hidden');
    act(() => {
      vi.advanceTimersByTime(50);
    });
    expect(screen.getByPlaceholderText('字段')).toHaveFocus();

    fireEvent.click(screen.getByRole('button', { name: '关闭' }));
    expect(document.body.style.overflow).toBe('');
    expect(trigger).toHaveFocus();
  });
});
