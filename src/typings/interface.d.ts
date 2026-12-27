type IconProp = import("@fortawesome/fontawesome-svg-core").IconProp;

interface PaneType {
  title: string;
  /** Short label shown under the left-rail icon */
  shortTitle: string;
  leftPane: React.FunctionComponent;
  rightPane: React.FunctionComponent;
  color: string;
  icon?: IconProp;
  svgComponent?: React.ComponentType<React.SVGProps<SVGSVGElement>>;
  fullScreen: boolean;
}

type PaneTypes = {
  [key in InterfaceSection]?: PaneType;
};

interface PanelType {
  title: string;
  panel: React.FunctionComponent;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  panelProps?: React.ComponentProps<any>;
  selectedColor: string;
  unselectedColor?: string;
  icon?: IconProp;
  svgComponent?: React.ComponentType<React.SVGProps<SVGSVGElement>>;
  ariaLabel?: string;
  statusDescription?: string;
  panelGroup?: string[];
}

interface PanelTypes {
  [key: string]: PanelType;
}

interface Option {
  name: string;
  value: string;
}

type saveButtonState = "enabled" | "disabled" | "pending";
