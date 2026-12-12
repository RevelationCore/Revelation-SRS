import { createRef } from 'react';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Input, LabelledField, Select, Textarea } from '../src/components/Input.js';

describe('LabelledField', () => {
  it('links the label, hint, error and existing description without losing the ref', () => {
    const ref = createRef<HTMLInputElement>();
    render(<><p id="extra">Keep this private.</p><LabelledField label="Name" htmlFor="name" required hint="Your legal name." error="Enter a name."><Input ref={ref} aria-describedby="extra" /></LabelledField></>);
    const input = screen.getByRole('textbox', { name: 'Name' });
    expect(input).toBeRequired();
    expect(input).toBeInvalid();
    expect(input).toHaveAccessibleDescription('Keep this private. Your legal name. Enter a name.');
    expect(screen.getByRole('alert')).toHaveTextContent('Enter a name.');
    expect(ref.current).toBe(input);
  });

  it('generates distinct ids and removes an error after correction', () => {
    const view = (error?: string) => <><LabelledField label="Reason" hint="Explain the change." error={error}><Textarea /></LabelledField><LabelledField label="Choice"><Select><option>One</option></Select></LabelledField></>;
    const { rerender } = render(view('Required'));
    const reason = screen.getByRole('textbox', { name: 'Reason' });
    expect(reason.id).not.toBe(screen.getByRole('combobox', { name: 'Choice' }).id);
    rerender(view());
    expect(reason).not.toBeInvalid();
    expect(reason).toHaveAccessibleDescription('Explain the change.');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
