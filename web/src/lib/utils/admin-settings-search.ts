import {
  createSettingsRegistry,
  searchEntries,
  type SettingEntry,
  type SettingItem,
  type SettingSection,
  type Translate,
  type TranslationKey,
} from '#lib/utils/settings-search.ts';

// Registry for the "Search settings" field on Administration > Settings. Keep it in sync with the sections in
// `routes/admin/system-settings/` and `StorageTemplateSettings.svelte`. The drift test
// (`routes/admin/system-settings/settings-search-drift.spec.ts`) fails for entries that are not on the page.
//
// Left out, because their labels are not translation keys: the OAuth fields issuer_url, client_id, client_secret,
// token_endpoint_auth_method, scope, id_token_signed_response_alg, userinfo_signed_response_alg, prompt and
// end_session_endpoint, and the "YYYY/MM/DD" storage template option.

const section = (key: string, titleKey: TranslationKey, subtitleKey?: TranslationKey): SettingSection => ({
  key,
  titleKey,
  subtitleKey,
});

const setting = (title: TranslationKey, subtitle?: TranslationKey): SettingItem => ({ title, subtitle });

const { entries, add } = createSettingsRegistry();

const authentication = section(
  'authentication',
  'admin.authentication_settings',
  'admin.authentication_settings_description',
);
add(authentication, []);
add(
  section('oauth', 'admin.oauth_settings', 'admin.oauth_settings_description'),
  [
    setting('admin.oauth_enable_description'),
    setting('admin.unlink_all_oauth_accounts', 'admin.unlink_all_oauth_accounts_description'),
    setting('admin.oauth_timeout', 'admin.oauth_timeout_description'),
    setting('admin.oauth_allow_insecure_requests', 'admin.oauth_allow_insecure_requests_description'),
    setting('admin.oauth_storage_label_claim', 'admin.oauth_storage_label_claim_description'),
    setting('admin.oauth_role_claim', 'admin.oauth_role_claim_description'),
    setting('admin.oauth_storage_quota_claim', 'admin.oauth_storage_quota_claim_description'),
    setting('admin.oauth_storage_quota_default', 'admin.oauth_storage_quota_default_description'),
    setting('admin.oauth_button_text'),
    setting('admin.oauth_account_management_url', 'admin.oauth_account_management_url_description'),
    setting('admin.oauth_auto_register', 'admin.oauth_auto_register_description'),
    setting('admin.oauth_auto_launch', 'admin.oauth_auto_launch_description'),
    {
      title: 'admin.oauth_mobile_redirect_uri_override',
      subtitle: 'admin.oauth_mobile_redirect_uri_override_description',
      subtitleValues: { callback: 'app.immich:///oauth-callback' },
    },
    setting('admin.oauth_mobile_redirect_uri'),
  ],
  [authentication],
);
add(
  section('passkey', 'admin.passkey_settings', 'admin.passkey_settings_description'),
  [
    setting('admin.passkey_enable_description'),
    setting('admin.passkey_domain', 'admin.passkey_domain_description'),
    setting('admin.passkey_additional_domains', 'admin.passkey_additional_domains_description'),
  ],
  [authentication],
);
add(
  section('password', 'admin.password_settings', 'admin.password_settings_description'),
  [setting('admin.password_enable_description')],
  [authentication],
);

add(section('backup', 'admin.backup_settings', 'admin.backup_settings_description'), [
  setting('admin.backup_database_enable_description'),
  setting('admin.cron_expression_presets'),
  setting('admin.cron_expression'),
  setting('admin.backup_keep_last_amount'),
]);

const image = section('image', 'admin.image_settings', 'admin.image_settings_description');
add(image, [
  setting('admin.image_prefer_wide_gamut', 'admin.image_prefer_wide_gamut_setting_description'),
  setting('admin.image_prefer_embedded_preview', 'admin.image_prefer_embedded_preview_setting_description'),
]);

const format = setting('admin.image_format', 'admin.image_format_description');
const resolution = setting('admin.image_resolution', 'admin.image_resolution_description');
const effort = setting('admin.image_effort', 'admin.image_effort_description');
const progressive = setting('admin.image_progressive', 'admin.image_progressive_description');
add(
  section('thumbnail-settings', 'admin.image_thumbnail_title', 'admin.image_thumbnail_description'),
  [
    format,
    resolution,
    setting('admin.image_quality', 'admin.image_thumbnail_quality_description'),
    effort,
    progressive,
  ],
  [image],
);
add(
  section('preview-settings', 'admin.image_preview_title', 'admin.image_preview_description'),
  [format, resolution, setting('admin.image_quality', 'admin.image_preview_quality_description'), effort, progressive],
  [image],
);
add(
  section('fullsize-settings', 'admin.image_fullsize_title', 'admin.image_fullsize_description'),
  [
    setting('admin.image_fullsize_enabled', 'admin.image_fullsize_enabled_description'),
    format,
    setting('admin.image_quality', 'admin.image_fullsize_quality_description'),
    effort,
    progressive,
  ],
  [image],
);

const integrity = section(
  'integrity-checks',
  'admin.integrity_checks_settings',
  'admin.integrity_checks_settings_description',
);
add(integrity, []);
add(
  section(
    'integrity-checks-missing-files',
    'admin.integrity_checks_missing_files',
    'admin.integrity_checks_missing_files_description',
  ),
  [setting('admin.integrity_checks_missing_files_enable_description'), setting('admin.cron_expression')],
  [integrity],
);
add(
  section(
    'integrity-checks-untracked-files',
    'admin.integrity_checks_untracked_files',
    'admin.integrity_checks_untracked_files_description',
  ),
  [setting('admin.integrity_checks_untracked_files_enable_description'), setting('admin.cron_expression')],
  [integrity],
);
add(
  section(
    'integrity-checks-checksum-files',
    'admin.integrity_checks_checksum_files',
    'admin.integrity_checks_checksum_files_description',
  ),
  [
    setting('admin.integrity_checks_checksum_files_enable_description'),
    setting('admin.cron_expression'),
    setting(
      'admin.integrity_checks_checksum_files_time_limit',
      'admin.integrity_checks_checksum_files_time_limit_description',
    ),
    setting(
      'admin.integrity_checks_checksum_files_percentage_limit',
      'admin.integrity_checks_checksum_files_percentage_limit_description',
    ),
  ],
  [integrity],
);

// One concurrency field per job queue, titled "{job} concurrency".
const jobNames: TranslationKey[] = [
  'admin.thumbnail_generation_job',
  'admin.metadata_extraction_job',
  'external_libraries',
  'admin.sidecar_job',
  'admin.machine_learning_smart_search',
  'admin.face_detection',
  'admin.machine_learning_facial_recognition',
  'admin.video_conversion_job',
  'admin.storage_template_migration',
  'admin.migration_job',
  'admin.machine_learning_ocr',
];
add(
  section('job', 'admin.job_settings', 'admin.job_settings_description'),
  jobNames.map((job) => ({ title: 'admin.job_concurrency', titleValueKeys: { job } })),
);

const library = section('external-library', 'admin.library_settings', 'admin.library_settings_description');
add(library, []);
add(
  section('library-watching', 'admin.library_watching_settings', 'admin.library_watching_settings_description'),
  [setting('admin.library_watching_enable_description')],
  [library],
);
add(
  section('library-scanning', 'admin.library_scanning', 'admin.library_scanning_description'),
  [
    setting('admin.library_scanning_enable_description'),
    setting('admin.cron_expression_presets'),
    setting('admin.cron_expression'),
  ],
  [library],
);

add(section('logging', 'admin.logging_settings', 'admin.manage_log_settings'), [
  setting('admin.logging_enable_description'),
  setting('level', 'admin.logging_level_description'),
]);

const machineLearning = section(
  'machine-learning',
  'admin.machine_learning_settings',
  'admin.machine_learning_settings_description',
);
add(machineLearning, [
  setting('admin.machine_learning_enabled', 'admin.machine_learning_enabled_description'),
  setting('url', 'admin.machine_learning_url_description'),
]);
add(
  section(
    'availability-checks',
    'admin.machine_learning_availability_checks',
    'admin.machine_learning_availability_checks_description',
  ),
  [
    setting('admin.machine_learning_availability_checks_enabled'),
    setting(
      'admin.machine_learning_availability_checks_interval',
      'admin.machine_learning_availability_checks_interval_description',
    ),
    setting(
      'admin.machine_learning_availability_checks_timeout',
      'admin.machine_learning_availability_checks_timeout_description',
    ),
  ],
  [machineLearning],
);
add(
  section('smart-search', 'admin.machine_learning_smart_search', 'admin.machine_learning_smart_search_description'),
  [
    setting('admin.machine_learning_smart_search_enabled', 'admin.machine_learning_smart_search_enabled_description'),
    setting('admin.machine_learning_clip_model'),
  ],
  [machineLearning],
);
add(
  section(
    'duplicate-detection',
    'admin.machine_learning_duplicate_detection',
    'admin.machine_learning_duplicate_detection_setting_description',
  ),
  [
    setting(
      'admin.machine_learning_duplicate_detection_enabled',
      'admin.machine_learning_duplicate_detection_enabled_description',
    ),
    setting(
      'admin.machine_learning_max_detection_distance',
      'admin.machine_learning_max_detection_distance_description',
    ),
  ],
  [machineLearning],
);
add(
  section(
    'facial-recognition',
    'admin.machine_learning_facial_recognition',
    'admin.machine_learning_facial_recognition_description',
  ),
  [
    setting(
      'admin.machine_learning_facial_recognition_setting',
      'admin.machine_learning_facial_recognition_setting_description',
    ),
    setting(
      'admin.machine_learning_facial_recognition_model',
      'admin.machine_learning_facial_recognition_model_description',
    ),
    setting('admin.machine_learning_min_detection_score', 'admin.machine_learning_min_detection_score_description'),
    setting(
      'admin.machine_learning_max_recognition_distance',
      'admin.machine_learning_max_recognition_distance_description',
    ),
    setting('admin.machine_learning_min_recognized_faces', 'admin.machine_learning_min_recognized_faces_description'),
  ],
  [machineLearning],
);
add(
  section('ocr', 'admin.machine_learning_ocr', 'admin.machine_learning_ocr_description'),
  [
    setting('admin.machine_learning_ocr_enabled', 'admin.machine_learning_ocr_enabled_description'),
    setting('admin.machine_learning_ocr_model', 'admin.machine_learning_ocr_model_description'),
    setting(
      'admin.machine_learning_ocr_min_detection_score',
      'admin.machine_learning_ocr_min_detection_score_description',
    ),
    setting(
      'admin.machine_learning_ocr_min_recognition_score',
      'admin.machine_learning_ocr_min_score_recognition_description',
    ),
    setting('admin.machine_learning_ocr_max_resolution', 'admin.machine_learning_ocr_max_resolution_description'),
  ],
  [machineLearning],
);

const location = section('location', 'admin.map_gps_settings', 'admin.map_gps_settings_description');
add(location, []);
add(
  section('map', 'admin.map_settings', 'admin.map_settings_description'),
  [
    setting('admin.map_enable_description', 'admin.map_implications'),
    setting('admin.map_light_style', 'admin.map_style_description'),
    setting('admin.map_dark_style', 'admin.map_style_description'),
  ],
  [location],
);
add(
  section('reverse-geocoding', 'admin.map_reverse_geocoding_settings'),
  [setting('admin.map_reverse_geocoding_enable_description')],
  [location],
);

add(section('metadata', 'admin.metadata_settings', 'admin.metadata_settings_description'), [
  setting('admin.metadata_faces_import_setting', 'admin.metadata_faces_import_setting_description'),
]);

add(section('nightly-tasks', 'admin.nightly_tasks_settings', 'admin.nightly_tasks_settings_description'), [
  setting('admin.nightly_tasks_start_time_setting', 'admin.nightly_tasks_start_time_setting_description'),
  setting('admin.nightly_tasks_database_cleanup_setting', 'admin.nightly_tasks_database_cleanup_setting_description'),
  setting(
    'admin.nightly_tasks_missing_thumbnails_setting',
    'admin.nightly_tasks_missing_thumbnails_setting_description',
  ),
  setting('admin.nightly_tasks_cluster_new_faces_setting', 'admin.nightly_tasks_cluster_faces_setting_description'),
  setting('admin.nightly_tasks_generate_memories_setting', 'admin.nightly_tasks_generate_memories_setting_description'),
  setting('admin.nightly_tasks_sync_quota_usage_setting', 'admin.nightly_tasks_sync_quota_usage_setting_description'),
]);

const notifications = section(
  'notifications',
  'admin.notification_settings',
  'admin.notification_settings_description',
);
add(notifications, []);
add(
  section('email', 'email', 'admin.notification_email_setting_description'),
  [
    setting('admin.notification_enable_email_notifications'),
    setting('host', 'admin.notification_email_host_description'),
    setting('port', 'admin.notification_email_port_description'),
    setting('username', 'admin.notification_email_username_description'),
    setting('password', 'admin.notification_email_password_description'),
    setting('admin.notification_email_secure', 'admin.notification_email_secure_description'),
    setting(
      'admin.notification_email_ignore_certificate_errors',
      'admin.notification_email_ignore_certificate_errors_description',
    ),
    setting('admin.notification_email_from_address', 'admin.notification_email_from_address_description'),
  ],
  [notifications],
);
add(
  section('apprise', 'apprise', 'admin.notification_apprise_setting_description'),
  [
    setting('admin.notification_enable_apprise_notifications'),
    setting('url', 'admin.notification_apprise_url_description'),
    setting('admin.notification_apprise_config_id', 'admin.notification_apprise_config_id_description'),
    setting('username', 'admin.notification_apprise_username_description'),
    setting('password', 'admin.notification_apprise_password_description'),
    setting('admin.notification_apprise_timeout', 'admin.notification_apprise_timeout_description'),
  ],
  [notifications],
);
add(
  section('templates', 'admin.template_email_settings', 'admin.template_settings_description'),
  [
    setting('admin.template_email_welcome'),
    setting('admin.template_email_invite_album'),
    setting('admin.template_email_update_album'),
  ],
  [notifications],
);

add(section('server', 'admin.server_settings', 'admin.server_settings_description'), [
  setting('admin.server_external_domain_settings', 'admin.server_external_domain_settings_description'),
  setting('admin.server_welcome_message', 'admin.server_welcome_message_description'),
  setting('admin.server_public_users', 'admin.server_public_users_description'),
]);

add(section('storage-template', 'admin.storage_template_settings', 'admin.storage_template_settings_description'), [
  setting('admin.storage_template_option_none', 'admin.storage_template_option_none_description'),
  setting('admin.storage_template_option_custom', 'admin.storage_template_option_custom_description'),
  setting('preset'),
  setting('template'),
  setting(
    'admin.storage_template_hash_verification_enabled',
    'admin.storage_template_hash_verification_enabled_description',
  ),
]);

add(section('theme', 'admin.theme_settings', 'admin.theme_settings_description'), [
  setting('admin.theme_custom_css_settings', 'admin.theme_custom_css_settings_description'),
]);

add(section('trash', 'admin.trash_settings', 'admin.trash_settings_description'), [
  setting('admin.trash_enabled_description'),
  setting('admin.trash_number_of_days', 'admin.trash_number_of_days_description'),
]);

add(section('user-settings', 'admin.user_settings', 'admin.user_settings_description'), [
  setting('admin.user_delete_delay_settings', 'admin.user_delete_delay_settings_description'),
]);

add(section('version-check', 'admin.version_check_settings', 'admin.version_check_settings_description'), [
  {
    title: 'admin.version_check_enabled_description',
    subtitle: 'admin.version_check_implications',
    subtitleValues: { server: 'version.immich.cloud' },
  },
  setting('admin.version_check_channel', 'admin.version_check_channel_description'),
]);

const transcoding = section(
  'video-transcoding',
  'admin.transcoding_settings',
  'admin.transcoding_settings_description',
);
add(transcoding, []);
add(
  section('transcoding-policy', 'admin.transcoding_policy', 'admin.transcoding_policy_description'),
  [
    setting('admin.transcoding_transcode_policy', 'admin.transcoding_transcode_policy_description'),
    setting('admin.transcoding_accepted_video_codecs', 'admin.transcoding_accepted_video_codecs_description'),
    setting('admin.transcoding_accepted_audio_codecs', 'admin.transcoding_accepted_audio_codecs_description'),
    setting('admin.transcoding_accepted_containers', 'admin.transcoding_accepted_containers_description'),
  ],
  [transcoding],
);
add(
  section('encoding-options', 'admin.transcoding_encoding_options', 'admin.transcoding_encoding_options_description'),
  [
    setting('admin.transcoding_video_codec', 'admin.transcoding_video_codec_description'),
    setting('admin.transcoding_audio_codec', 'admin.transcoding_audio_codec_description'),
    setting('admin.transcoding_target_resolution', 'admin.transcoding_target_resolution_description'),
    setting('admin.transcoding_constant_rate_factor', 'admin.transcoding_constant_rate_factor_description'),
    setting('admin.transcoding_preset_preset', 'admin.transcoding_preset_preset_description'),
    setting('admin.transcoding_max_bitrate', 'admin.transcoding_max_bitrate_description'),
    setting('admin.transcoding_threads', 'admin.transcoding_threads_description'),
    setting('admin.transcoding_tone_mapping', 'admin.transcoding_tone_mapping_description'),
    setting('admin.transcoding_two_pass_encoding', 'admin.transcoding_two_pass_encoding_setting_description'),
  ],
  [transcoding],
);
add(
  section(
    'hardware-acceleration',
    'admin.transcoding_hardware_acceleration',
    'admin.transcoding_hardware_acceleration_description',
  ),
  [
    setting('admin.transcoding_acceleration_api', 'admin.transcoding_acceleration_api_description'),
    setting('admin.transcoding_hardware_decoding', 'admin.transcoding_hardware_decoding_setting_description'),
    setting('admin.transcoding_constant_quality_mode', 'admin.transcoding_constant_quality_mode_description'),
    setting('admin.transcoding_temporal_aq', 'admin.transcoding_temporal_aq_description'),
    setting('admin.transcoding_preferred_hardware_device', 'admin.transcoding_preferred_hardware_device_description'),
  ],
  [transcoding],
);
add(
  section('advanced-options', 'advanced', 'admin.transcoding_advanced_options_description'),
  [
    setting('admin.transcoding_max_b_frames', 'admin.transcoding_max_b_frames_description'),
    setting('admin.transcoding_reference_frames', 'admin.transcoding_reference_frames_description'),
    setting('admin.transcoding_max_keyframe_interval', 'admin.transcoding_max_keyframe_interval_description'),
  ],
  [transcoding],
);
add(
  section('realtime-transcoding', 'admin.transcoding_realtime', 'admin.transcoding_realtime_description'),
  [
    setting('admin.transcoding_realtime_enabled', 'admin.transcoding_realtime_enabled_description'),
    setting('admin.transcoding_realtime_video_codecs', 'admin.transcoding_realtime_video_codecs_description'),
    setting('admin.transcoding_realtime_resolutions', 'admin.transcoding_realtime_resolutions_description'),
  ],
  [transcoding],
);

export const adminSettingsRegistry: readonly SettingEntry[] = entries;

export const searchAdminSettings = (query: string, translate: Translate) =>
  searchEntries(adminSettingsRegistry, query, translate);
