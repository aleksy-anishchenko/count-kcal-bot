// Тестовые данные и переключение ролей доступны только в явно выбранном режиме demo.
if (import.meta.env.MODE === 'demo') {
  void import('./demo')
} else {
  void import('./onboarding')
}
