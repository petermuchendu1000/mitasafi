import { cva, type VariantProps } from "class-variance-authority";
import { forwardRef } from "react";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 rounded-lg font-semibold leading-snug transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-50",
  {
    variants: {
      variant: {
        primary: "action-primary",
        brand: "bg-brand-800 text-white hover:bg-brand-900",
        cta: "action-primary",
        success:
          "bg-emerald-700 text-white hover:bg-emerald-800 focus-visible:ring-emerald-700",
        secondary:
          "border border-brand-700 bg-white text-brand-700 hover:bg-brand-50",
        ghost: "text-gray-700 hover:text-brand-800 hover:bg-gray-100",
        link: "text-brand-700 hover:text-brand-800 underline-offset-4 hover:underline",
        white:
          "bg-white text-gray-900 hover:bg-gray-50 focus-visible:outline-white",
        outline:
          "border border-white/65 text-white hover:bg-white/10 focus-visible:outline-white",
      },
      size: {
        sm: "min-h-10 px-3 py-2 text-sm",
        md: "min-h-11 px-4 py-2.5 text-base",
        lg: "min-h-12 px-5 py-3 text-base",
        xl: "min-h-14 px-6 py-3.5 text-lg",
      },
      fullWidth: {
        true: "w-full",
        false: "",
      },
    },
    defaultVariants: {
      variant: "primary",
      size: "md",
      fullWidth: false,
    },
  },
);

export interface ButtonProps
  extends
    React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  leftIcon?: React.ReactNode;
  rightIcon?: React.ReactNode;
  isLoading?: boolean;
}

const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      className,
      variant,
      size,
      fullWidth,
      leftIcon,
      rightIcon,
      isLoading,
      children,
      disabled,
      ...props
    },
    ref,
  ) => {
    return (
      <button
        className={cn(buttonVariants({ variant, size, fullWidth, className }))}
        ref={ref}
        disabled={disabled || isLoading}
        {...props}
        aria-busy={isLoading || props["aria-busy"]}
      >
        {isLoading ? (
          <svg
            className="size-5 shrink-0 animate-spin"
            aria-hidden="true"
            xmlns="http://www.w3.org/2000/svg"
            fill="none"
            viewBox="0 0 24 24"
          >
            <circle
              className="opacity-25"
              cx="12"
              cy="12"
              r="10"
              stroke="currentColor"
              strokeWidth="4"
            />
            <path
              className="opacity-75"
              fill="currentColor"
              d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
            />
          </svg>
        ) : (
          leftIcon
        )}
        {children}
        {!isLoading && rightIcon}
      </button>
    );
  },
);

Button.displayName = "Button";

export { Button, buttonVariants };
