// @nexus/ui — the design system (docs/11 §3.6, docs/14). Styles: `@nexus/ui/styles.css`.
// No API calls, no router, no hard-coded text: data and labels come in as props.
export { cn } from './lib/cn.js';

// Primitives (shadcn/ui on Radix)
export { Badge, type BadgeProps, badgeVariants } from './primitives/badge.js';
export { Button, type ButtonProps, buttonVariants } from './primitives/button.js';
export {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from './primitives/card.js';
export { Checkbox } from './primitives/checkbox.js';
export {
  Command,
  CommandDialog,
  type CommandDialogProps,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  CommandShortcut,
} from './primitives/command.js';
export {
  Dialog,
  DialogClose,
  DialogContent,
  type DialogContentProps,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
} from './primitives/dialog.js';
export { Input } from './primitives/input.js';
export { NativeSelect } from './primitives/native-select.js';
export {
  Popover,
  PopoverAnchor,
  PopoverClose,
  PopoverContent,
  PopoverTrigger,
} from './primitives/popover.js';
export {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from './primitives/select.js';
export {
  Sheet,
  SheetClose,
  SheetContent,
  type SheetContentProps,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from './primitives/sheet.js';
export { Skeleton } from './primitives/skeleton.js';
export {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from './primitives/table.js';
export { Tabs, TabsContent, TabsList, TabsTrigger } from './primitives/tabs.js';
export { Textarea } from './primitives/textarea.js';
export { Toaster, type ToasterProps } from './primitives/toaster.js';
export { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from './primitives/tooltip.js';
// Apps call `toast()` from here, never from sonner directly, so the library can change.
export { toastWithUndo, type UndoToastOptions } from './lib/toast.js';
export { toast } from 'sonner';
// Client branding: AA-safe brand tokens (server-safe, pure).
export {
  BRAND_SURFACES,
  brandCss,
  type BrandModeTokens,
  type BrandTokens,
  brandTokens,
  contrastRatio,
} from './lib/brand.js';

// Composites
export { ConfirmDialog, type ConfirmDialogProps } from './composites/ConfirmDialog.js';
export { DateText, type DateTextProps } from './composites/DateText.js';
export { EmptyState, type EmptyStateProps } from './composites/EmptyState.js';
export { ErrorState, type ErrorStateProps } from './composites/ErrorState.js';
export {
  FormField,
  type FormFieldControlProps,
  type FormFieldProps,
} from './composites/FormField.js';
export {
  InlineAlert,
  type InlineAlertProps,
  type InlineAlertTone,
} from './composites/InlineAlert.js';
export {
  KanbanBoard,
  type KanbanBoardProps,
  type KanbanCard,
  type KanbanLane,
} from './composites/KanbanBoard.js';
export { MoneyText, type MoneyTextProps } from './composites/MoneyText.js';
export { OfflineBanner, type OfflineBannerProps } from './composites/OfflineBanner.js';
export { PageHeader, type PageHeaderProps } from './composites/PageHeader.js';
export { PasswordInput, type PasswordInputProps } from './composites/PasswordInput.js';
export {
  ProjectPicker,
  type ProjectPickerLabels,
  type ProjectPickerOption,
  type ProjectPickerProps,
  projectMatches,
  RECENT_FROM,
  RECENT_SHOWN,
} from './composites/ProjectPicker.js';
export { QrCode, type QrCodeProps } from './composites/QrCode.js';
export { SaveBar, type SaveBarProps, useUnsavedChangesPrompt } from './composites/SaveBar.js';
export { StatCard, type StatCardComparison, type StatCardProps } from './composites/StatCard.js';
export {
  isStatusTone,
  STATUS_TONES,
  StatusBadge,
  type StatusBadgeProps,
  type StatusTone,
} from './composites/StatusBadge.js';

// Metadata renderers (P2-09/P2-10)
export { Chart, type ChartLabels, type ChartProps, type ChartSeries } from './metadata/Chart.js';
export { ChildTable, type ChildTableProps } from './metadata/ChildTable.js';
export {
  aggregate,
  type BulkAction,
  DataGrid,
  type DataGridLabels,
  type DataGridProps,
  quickFilterToFilter,
  type SortState,
} from './metadata/DataGrid.js';
export { FieldDisplay, FieldInput, type FieldInputProps } from './metadata/FieldInput.js';
export { LookupInput, type LookupInputProps } from './metadata/LookupInput.js';
export { MetadataForm, type MetadataFormProps } from './metadata/MetadataForm.js';
export type {
  ComponentRegistry,
  FieldLevel,
  LookupOption,
  LookupSearch,
  MetadataFormLabels,
  RegisteredComponentProps,
} from './metadata/types.js';

// Layout
export { AppShell, type AppShellProps } from './layout/AppShell.js';
export { BackLink, type BackLinkProps } from './layout/BackLink.js';
export { type BreadcrumbItem, Breadcrumbs, type BreadcrumbsProps } from './layout/Breadcrumbs.js';
export type { LinkComponent, LinkLikeProps } from './layout/link.js';
export {
  Sidebar,
  type SidebarGroup,
  type SidebarItem,
  type SidebarProps,
} from './layout/Sidebar.js';
export { Topbar, type TopbarProps } from './layout/Topbar.js';
