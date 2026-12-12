declare const metadata: {
  preprocessors: string[];
  layers: { id: string; isDefault?: boolean; isLighting?: boolean }[];
  objects: Record<string, any>;
};
export default metadata;
