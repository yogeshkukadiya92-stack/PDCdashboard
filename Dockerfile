FROM node:24-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY server.js cfl-lp.js access-policy.js meeting-api.js meeting-plan.js crm-domain.js callflow-api.js growth.js calendar.js service-catalog.js service-period.js monitoring-api.js monitor-reports.js monitor-answers.js reminder-service.js ./
COPY index.html app.js meetings.js meetings.css crm.js sales-overview.js sales-summary.js sales-demo.js operations.js calendar-ui.js styles.css crm.css seed-data.js ./
COPY monitoring.js monitor-metrics.js monitoring.css monitor-tools.js monitor-tools.css checkin.html checkins.js checkins.css reminders.js pdc-sw.js ./
COPY weekly-form.html weekly-form.js weekly-form.css ./
COPY assets ./assets
RUN mkdir -p /app/data && chown -R node:node /app
USER node
ENV PORT=80 DATA_DIR=/app/data
EXPOSE 80
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD node -e "fetch('http://127.0.0.1:80/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server.js"]
