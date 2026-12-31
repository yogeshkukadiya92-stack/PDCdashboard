FROM node:24-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY server.js zoho-books.js cfl-lp.js access-policy.js meeting-api.js meeting-plan.js crm-domain.js callflow-api.js growth.js calendar.js service-catalog.js service-period.js monitoring-api.js monitor-reports.js monitor-answers.js reminder-service.js ./
COPY index.html app.js meetings.js meetings.css crm.js sales-overview.js sales-summary.js operations.js calendar-ui.js styles.css crm.css ./
COPY monitoring.js monitor-metrics.js monitoring.css monitor-tools.js monitor-tools.css checkin.html checkins.js checkins.css reminders.js pdc-sw.js ./
COPY weekly-form.html weekly-form.js weekly-form.css ./
COPY assets ./assets
RUN mkdir -p /app/data && chown node:node /app/data
USER node
ENV PORT=80 DATA_DIR=/app/data
EXPOSE 80
HEALTHCHECK --interval=30s --timeout=15s --start-period=30s --retries=3 CMD ["busybox", "wget", "-q", "-T", "12", "-O", "/dev/null", "http://127.0.0.1:80/api/health"]
CMD ["node", "server.js"]
