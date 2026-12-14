import { type DefaultCommand, ScopePaths, type ScopePathsOptions } from '@zf/config';
import { TsModuleLoader } from '../loader/ts-loader.ts';

/** Read local `./zedflow.config.ts` defaultCommand without global inheritance or state creation. */
export const loadLocalDefaultCommand = async (
  options: ScopePathsOptions = {},
): Promise<DefaultCommand | undefined> => {
  const paths = new ScopePaths(options);
  const config = await new TsModuleLoader(true).loadZedflowConfig(
    paths.configFile('project'),
    'project',
    paths.cacheDir('project'),
  );
  return config?.defaultCommand;
};
