import { useToastStore } from '@/stores/toastStore'

const VARIANT_CLASSES = {
  success: 'bg-green-600 text-white',
  error: 'bg-red-600 text-white',
  info: 'bg-gray-800 text-white',
}

export function ToastContainer() {
  const { toasts, dismiss } = useToastStore()

  // The live region is always in the page: screen readers announce what is
  // added to a region they already know, not a region that appears with it.
  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 pointer-events-none"
    >
      {toasts.map((t) => (
        <div
          key={t.id}
          // An error interrupts; success and info wait their turn.
          role={t.variant === 'error' ? 'alert' : undefined}
          className={`flex items-center gap-3 px-4 py-2.5 rounded-lg shadow-lg text-sm font-medium pointer-events-auto animate-in slide-in-from-right-2 ${VARIANT_CLASSES[t.variant]}`}
        >
          <span className="flex-1">{t.message}</span>
          <button
            type="button"
            onClick={() => dismiss(t.id)}
            className="opacity-70 hover:opacity-100 text-xs"
            aria-label="Dismiss"
          >
            ✕
          </button>
        </div>
      ))}
    </div>
  )
}
