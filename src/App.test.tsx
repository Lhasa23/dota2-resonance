import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import App from './App';

beforeEach(() => {
  window.localStorage.clear();
});

describe('App settings reset', () => {
  it('restores the documented notification default even when permission is not granted', () => {
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: /手动计时/ }));
    fireEvent.click(screen.getByRole('button', { name: '打开提醒设置' }));
    expect(screen.getByRole('dialog', { name: '提醒设置' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('switch', { name: '合成提示音：已开启' }));
    expect(screen.getByRole('switch', { name: '合成提示音：已关闭' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /恢复默认选项/ }));

    expect(screen.getByRole('switch', { name: '合成提示音：已开启' })).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: '系统通知：已开启' })).toBeInTheDocument();
    expect(
      screen.getByRole('switch', { name: '事件时刻再提醒一次：已关闭' }),
    ).toBeInTheDocument();
  });
});
