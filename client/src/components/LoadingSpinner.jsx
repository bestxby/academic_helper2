import { Loader2 } from 'lucide-react';

export default function LoadingSpinner({ text = '处理中...' }) {
  return (
    <div className="flex items-center gap-2 text-primary-600">
      <Loader2 className="w-5 h-5 animate-spin" />
      <span className="text-sm">{text}</span>
    </div>
  );
}
