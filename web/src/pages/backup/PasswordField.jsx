import { Field } from '../../components/ui.jsx';

export const PasswordField = ({ value, onChange }) => (
  <Field label="Password di accesso" hint="Richiesta di nuovo per le operazioni sui token delle sedi">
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
