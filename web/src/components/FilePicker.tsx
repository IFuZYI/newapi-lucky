import {
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type ComponentPropsWithoutRef,
  type Ref,
} from 'react';

// Keep the native input over the whole target for touch, keyboard, drop and form submission.
export function FilePicker({
  ref,
  onChange,
  ...props
}: ComponentPropsWithoutRef<'input'> & {
  ref?: Ref<{ clear: () => void }>;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [filename, setFilename] = useState('');
  useImperativeHandle(ref, () => ({
    clear() {
      if (input.current) input.current.value = '';
      setFilename('');
    },
  }));
  useEffect(() => {
    const form = input.current?.form;
    const reset = () => setFilename('');
    form?.addEventListener('reset', reset);
    return () => form?.removeEventListener('reset', reset);
  }, []);
  return (
    <span className="file-picker">
      <input
        {...props}
        ref={input}
        type="file"
        onChange={(event) => {
          onChange?.(event);
          setFilename(event.currentTarget.files?.[0]?.name ?? '');
        }}
      />
      <strong aria-hidden="true">{filename ? '重新选择' : '选择文件'}</strong>
      <span aria-hidden="true" title={filename}>
        {filename || '未选择文件'}
      </span>
    </span>
  );
}
