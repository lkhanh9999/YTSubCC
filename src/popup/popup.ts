* {
  box-sizing: border-box;
  margin: 0;
  padding: 0;
}

body {
  width: 350px;
  max-height: 580px;
  overflow-y: auto;
  font-family: 'Segoe UI', Roboto, Arial, sans-serif;
  background: #0f172a;
  color: #f8fafc;
}

.app {
  padding: 14px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-bottom: 10px;
  border-bottom: 1px solid #1e293b;
}

.brand {
  display: flex;
  align-items: center;
  gap: 10px;
}

.badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 26px;
  border-radius: 6px;
  background: #ff0033;
  color: #ffffff;
  font-weight: 800;
  font-size: 13px;
}

.header h1 {
  font-size: 15px;
  font-weight: 700;
}

.subtitle {
  font-size: 11px;
  color: #94a3b8;
}

.section-title {
  font-size: 11px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.6px;
  color: #38bdf8;
}

.section-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.switch {
  position: relative;
  display: inline-block;
  width: 42px;
  height: 24px;
}

.switch.small {
  width: 38px;
  height: 20px;
}

.switch input {
  opacity: 0;
  width: 0;
  height: 0;
}

.slider {
  position: absolute;
  cursor: pointer;
  inset: 0;
  background-color: #334155;
  border-radius: 24px;
  transition: 0.2s;
}

.slider::before {
  content: '';
  position: absolute;
  height: 18px;
  width: 18px;
  left: 3px;
  bottom: 3px;
  background-color: #ffffff;
  border-radius: 50%;
  transition: 0.2s;
}

.switch.small .slider::before {
  height: 14px;
  width: 14px;
}

.switch input:checked + .slider {
  background-color: #ff0033;
}

.switch.small input:checked + .slider {
  background-color: #0ea5e9;
}

.switch input:checked + .slider::before {
  transform: translateX(18px);
}

.controls {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.field.row {
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
}

.label-row {
  display: flex;
  justify-content: space-between;
  font-size: 12px;
}

label {
  font-size: 12px;
  color: #cbd5e1;
  font-weight: 500;
}

select,
input[type='text'],
input[type='password'] {
  width: 100%;
  padding: 7px 10px;
  border-radius: 6px;
  border: 1px solid #334155;
  background: #1e293b;
  color: #f8fafc;
  font-size: 12px;
  outline: none;
}

select:focus,
input[type='text']:focus,
input[type='password']:focus {
  border-color: #ff0033;
}

input[type='range'] {
  width: 100%;
  accent-color: #ff0033;
  cursor: pointer;
}

.divider {
  height: 1px;
  background: #1e293b;
  margin: 2px 0;
}

.api-fields {
  display: flex;
  flex-direction: column;
  gap: 9px;
}

.hidden {
  display: none;
}

.footer {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding-top: 6px;
  border-top: 1px solid #1e293b;
}

.btn-secondary {
  width: 100%;
  padding: 8px;
  border-radius: 6px;
  border: 1px solid #334155;
  background: #1e293b;
  color: #e2e8f0;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}

.btn-secondary:hover {
  background: #334155;
}

.status-text {
  min-height: 15px;
  font-size: 11px;
  color: #38bdf8;
  text-align: center;
}
