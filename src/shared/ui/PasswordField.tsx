import { useState } from 'react';
import { Platform } from 'react-native';
import Eye from 'lucide-react-native/icons/eye';
import EyeOff from 'lucide-react-native/icons/eye-off';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Field, type FieldProps } from './components';
import { colors } from './theme';

type PasswordFieldProps = Omit<FieldProps, 'secureTextEntry' | 'endAdornment' | 'autoComplete'> & {
  autoComplete: 'current-password' | 'new-password';
};

export function PasswordField({ autoComplete, ...props }: PasswordFieldProps) {
  const [visible, setVisible] = useState(false);
  return <Field {...props}
    autoCapitalize="none"
    autoCorrect={false}
    autoComplete={autoComplete}
    secureTextEntry={!visible}
    endAdornment={<Button
      variant="ghost"
      size="icon"
      accessibilityRole="button"
      accessibilityLabel={visible ? '비밀번호 숨기기' : '비밀번호 표시'}
      accessibilityState={{ disabled: props.editable === false }}
      disabled={props.editable === false}
      onPress={() => setVisible((current) => !current)}
      style={{ width: 48, height: 48 }}
    >
      {/* size-[22px]: on the web the button shrinks an SVG without a size- class to 16px (S21-I). */}
      <Icon as={visible ? EyeOff : Eye} size={22} className="size-[22px]" color={colors.primary} {...(Platform.OS === 'web' ? { 'aria-hidden': true, focusable: false } : { accessible: false })} />
    </Button>}
  />;
}
