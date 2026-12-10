import { Field } from './ui.jsx';

/**
 * Password di accesso chiesta di nuovo per un'operazione delicata.
 * @param {{ value: string, onChange: (value: string) => void, hint?: string }} props
 */
export const PasswordField = ({
  value,
  onChange,
  hint = 'Richiesta di nuovo per le operazioni sui token delle sedi',
}) => (
  <Field label="Password di accesso" hint={hint}>
    <input
      className="input"
      type="password"
      autoComplete="current-password"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      required
    />
  </Field>
);
